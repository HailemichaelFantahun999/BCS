from collections import defaultdict
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import (
    Agency,
    BudgetAllocation,
    BudgetCode,
    BudgetLine,
    BudgetLineFunding,
    Expense,
    FiscalYear,
    FundingSource,
    ResultsFramework,
)
from django.contrib.auth.models import Group

from .permissions import ADMIN, ROLE_GROUPS, ROLE_LABELS, ROLES, user_role
from .services import ZERO, allocation_amount, committed_on_line


def fmt(amount):
    return f"ETB {amount:,.2f}"


def user_name(user):
    return (user.get_full_name() or user.username) if user else None


# --------------------------------------------------------------------------- users

class MeSerializer(serializers.ModelSerializer):
    role = serializers.SerializerMethodField()
    role_label = serializers.SerializerMethodField()
    full_name = serializers.SerializerMethodField()

    class Meta:
        model = get_user_model()
        fields = ["id", "username", "email", "first_name", "last_name", "full_name", "role", "role_label"]

    def get_role(self, obj):
        return user_role(obj)

    def get_role_label(self, obj):
        return ROLE_LABELS.get(user_role(obj), "")

    def get_full_name(self, obj):
        return obj.get_full_name() or obj.username


def _check_password(password, user=None):
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError as DjangoValidationError
    try:
        validate_password(password, user)
    except DjangoValidationError as e:
        raise serializers.ValidationError({"password": list(e.messages)})


class UserAdminSerializer(serializers.ModelSerializer):
    """Used by administrators to create and edit accounts."""

    role = serializers.ChoiceField(choices=ROLES, write_only=True)
    role_label = serializers.SerializerMethodField()
    full_name = serializers.SerializerMethodField()
    password = serializers.CharField(write_only=True, required=False, allow_blank=False, trim_whitespace=False)

    class Meta:
        model = get_user_model()
        fields = ["id", "username", "email", "first_name", "last_name", "full_name", "role", "role_label",
                  "is_active", "last_login", "date_joined", "password"]
        read_only_fields = ["last_login", "date_joined"]

    def get_role_label(self, obj):
        return ROLE_LABELS.get(user_role(obj), "")

    def get_full_name(self, obj):
        return obj.get_full_name() or obj.username

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["role"] = user_role(obj)
        return data

    def validate(self, attrs):
        if self.instance is None and not attrs.get("password"):
            raise serializers.ValidationError({"password": "A password is required for a new user."})
        if attrs.get("password"):
            probe = self.instance or get_user_model()(
                username=attrs.get("username", ""), email=attrs.get("email", ""),
                first_name=attrs.get("first_name", ""), last_name=attrs.get("last_name", ""))
            _check_password(attrs["password"], probe)
        request = self.context.get("request")
        if self.instance is not None and request and self.instance.pk == request.user.pk:
            if attrs.get("role", ADMIN) != ADMIN:
                raise serializers.ValidationError({"role": "You cannot remove your own administrator role."})
            if attrs.get("is_active") is False:
                raise serializers.ValidationError({"is_active": "You cannot deactivate your own account."})
        return attrs

    def _apply_role(self, user, role):
        user.is_superuser = user.is_staff = role == ADMIN
        user.save()
        user.groups.remove(*Group.objects.filter(name__in=ROLE_GROUPS))
        if role != ADMIN:
            user.groups.add(Group.objects.get_or_create(name=role)[0])

    def create(self, validated):
        role = validated.pop("role")
        password = validated.pop("password")
        user = get_user_model()(**validated)
        user.set_password(password)
        self._apply_role(user, role)
        return user

    def update(self, user, validated):
        role = validated.pop("role", None)
        password = validated.pop("password", None)
        for field, value in validated.items():
            setattr(user, field, value)
        if password:
            user.set_password(password)
        self._apply_role(user, role or user_role(user))
        return user


class PasswordResetSerializer(serializers.Serializer):
    password = serializers.CharField(trim_whitespace=False)

    def validate(self, attrs):
        _check_password(attrs["password"], self.context.get("user"))
        return attrs


# --------------------------------------------------------------------------- master data

class FiscalYearSerializer(serializers.ModelSerializer):
    class Meta:
        model = FiscalYear
        fields = ["id", "name", "start_date", "end_date", "is_active", "is_closed"]

    def validate(self, attrs):
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start and end and start >= end:
            raise serializers.ValidationError({"end_date": "End date must be after start date."})
        return attrs


class AgencySerializer(serializers.ModelSerializer):
    class Meta:
        model = Agency
        fields = ["id", "code", "name", "name_am", "is_active"]


class ResultsFrameworkSerializer(serializers.ModelSerializer):
    class Meta:
        model = ResultsFramework
        fields = ["id", "code", "title", "description", "is_active"]


class BudgetCodeSerializer(serializers.ModelSerializer):
    class Meta:
        model = BudgetCode
        fields = ["id", "code", "category", "description", "is_active"]


class FundingSourceSerializer(serializers.ModelSerializer):
    class Meta:
        model = FundingSource
        fields = ["id", "code", "name", "name_am", "sort_order", "is_active"]


# --------------------------------------------------------------------------- budget lines

class FundingItemSerializer(serializers.Serializer):
    funding_source = serializers.PrimaryKeyRelatedField(queryset=FundingSource.objects.all())
    code = serializers.CharField(source="funding_source.code", read_only=True)
    amount = serializers.DecimalField(max_digits=16, decimal_places=2, min_value=Decimal("0"))


class AllocationItemSerializer(serializers.Serializer):
    budget_code = serializers.PrimaryKeyRelatedField(queryset=BudgetCode.objects.all())
    code = serializers.CharField(source="budget_code.code", read_only=True)
    description = serializers.CharField(source="budget_code.description", read_only=True)
    amount = serializers.DecimalField(max_digits=16, decimal_places=2, min_value=Decimal("0"))


class BudgetLineSerializer(serializers.ModelSerializer):
    fundings = FundingItemSerializer(many=True, required=False)
    allocations = AllocationItemSerializer(many=True, required=False)
    agency_code = serializers.CharField(source="agency.code", read_only=True)
    agency_name = serializers.CharField(source="agency.name", read_only=True)
    rfw_code = serializers.CharField(source="rfw.code", read_only=True)
    rfw_title = serializers.CharField(source="rfw.title", read_only=True)
    fiscal_year_name = serializers.CharField(source="fiscal_year.name", read_only=True)
    total_funding = serializers.SerializerMethodField()
    total_allocated = serializers.SerializerMethodField()
    total_spent = serializers.SerializerMethodField()
    committed_by_code = serializers.SerializerMethodField()
    committed_by_source = serializers.SerializerMethodField()

    class Meta:
        model = BudgetLine
        fields = [
            "id", "fiscal_year", "fiscal_year_name", "agency", "agency_code", "agency_name",
            "rfw", "rfw_code", "rfw_title", "notes", "fundings", "allocations",
            "target_sene", "target_q4", "target_annual", "required_budget", "funding_gap",
            "partner_sources", "partner_breakdown",
            "total_funding", "total_allocated", "total_spent",
            "committed_by_code", "committed_by_source",
            "created_at", "updated_at",
        ]
        validators = []  # uniqueness is checked in validate() with a friendlier message

    # -- read helpers (use prefetched `expenses` when available)
    def _expenses(self, obj):
        return list(obj.expenses.all())

    def get_total_funding(self, obj):
        return obj.total_funding

    def get_total_allocated(self, obj):
        return obj.total_allocated

    def get_total_spent(self, obj):
        return sum((e.amount for e in self._expenses(obj)), ZERO)

    def get_committed_by_code(self, obj):
        out = defaultdict(lambda: ZERO)
        for e in self._expenses(obj):
            out[str(e.budget_code_id)] += e.amount
        return dict(out)

    def get_committed_by_source(self, obj):
        out = defaultdict(lambda: ZERO)
        for e in self._expenses(obj):
            out[str(e.funding_source_id)] += e.amount
        return dict(out)

    # -- validation
    def validate(self, attrs):
        inst = self.instance
        fiscal_year = attrs.get("fiscal_year", getattr(inst, "fiscal_year", None))
        agency = attrs.get("agency", getattr(inst, "agency", None))
        rfw = attrs.get("rfw", getattr(inst, "rfw", None))

        if fiscal_year and fiscal_year.is_closed:
            raise serializers.ValidationError("This fiscal year is closed and cannot be changed.")
        if inst and inst.fiscal_year.is_closed:
            raise serializers.ValidationError("This budget line belongs to a closed fiscal year.")

        dup = BudgetLine.objects.filter(fiscal_year=fiscal_year, agency=agency, rfw=rfw)
        if inst:
            dup = dup.exclude(pk=inst.pk)
        if dup.exists():
            raise serializers.ValidationError(
                f"A budget line for {agency.code} / RFW {rfw.code} already exists in {fiscal_year.name}."
            )

        if "fundings" in attrs:
            fundings = {f["funding_source"]: f["amount"] for f in attrs["fundings"]}
            if len(fundings) != len(attrs["fundings"]):
                raise serializers.ValidationError({"fundings": "Each funding source may appear only once."})
        else:
            fundings = {f.funding_source: f.amount for f in inst.fundings.all()} if inst else {}

        if "allocations" in attrs:
            allocations = {a["budget_code"]: a["amount"] for a in attrs["allocations"]}
            if len(allocations) != len(attrs["allocations"]):
                raise serializers.ValidationError({"allocations": "Each budget code may appear only once."})
        else:
            allocations = {a.budget_code: a.amount for a in inst.allocations.all()} if inst else {}

        total_funding = sum(fundings.values(), ZERO)
        total_alloc = sum(allocations.values(), ZERO)
        if total_alloc > total_funding:
            raise serializers.ValidationError({
                "allocations": f"Allocations ({fmt(total_alloc)}) exceed the line's total funding "
                               f"({fmt(total_funding)})."
            })

        # Existing spending must still be covered after the change.
        if inst:
            for code in BudgetCode.objects.filter(expenses__budget_line=inst).distinct():
                spent = committed_on_line(inst, budget_code=code)
                if allocations.get(code, ZERO) < spent and not settings.BUDGET_ALLOW_OVERSPEND:
                    raise serializers.ValidationError({
                        "allocations": f"Code {code.code} already has {fmt(spent)} spent; "
                                       f"its allocation cannot be lower than that."
                    })
            for src in FundingSource.objects.filter(expenses__budget_line=inst).distinct():
                spent = committed_on_line(inst, funding_source=src)
                if fundings.get(src, ZERO) < spent and not settings.BUDGET_ALLOW_OVERSPEND:
                    raise serializers.ValidationError({
                        "fundings": f"{src.name} already has {fmt(spent)} spent; "
                                    f"its funding cannot be lower than that."
                    })
        return attrs

    # -- write
    def _replace_items(self, line, fundings, allocations):
        if fundings is not None:
            keep = []
            for item in fundings:
                if item["amount"] > 0:
                    BudgetLineFunding.objects.update_or_create(
                        line=line, funding_source=item["funding_source"], defaults={"amount": item["amount"]}
                    )
                    keep.append(item["funding_source"].pk)
            line.fundings.exclude(funding_source_id__in=keep).delete()
        if allocations is not None:
            keep = []
            for item in allocations:
                if item["amount"] > 0:
                    BudgetAllocation.objects.update_or_create(
                        line=line, budget_code=item["budget_code"], defaults={"amount": item["amount"]}
                    )
                    keep.append(item["budget_code"].pk)
            line.allocations.exclude(budget_code_id__in=keep).delete()

    def create(self, validated_data):
        fundings = validated_data.pop("fundings", [])
        allocations = validated_data.pop("allocations", [])
        line = BudgetLine.objects.create(**validated_data)
        self._replace_items(line, fundings, allocations)
        return line

    def update(self, instance, validated_data):
        fundings = validated_data.pop("fundings", None)
        allocations = validated_data.pop("allocations", None)
        for key, value in validated_data.items():
            setattr(instance, key, value)
        instance.save()
        self._replace_items(instance, fundings, allocations)
        return instance


# --------------------------------------------------------------------------- expenses

class ExpenseSerializer(serializers.ModelSerializer):
    agency_code = serializers.CharField(source="budget_line.agency.code", read_only=True)
    rfw_code = serializers.CharField(source="budget_line.rfw.code", read_only=True)
    fiscal_year = serializers.IntegerField(source="budget_line.fiscal_year_id", read_only=True)
    budget_code_code = serializers.CharField(source="budget_code.code", read_only=True)
    budget_code_description = serializers.CharField(source="budget_code.description", read_only=True)
    funding_source_code = serializers.CharField(source="funding_source.code", read_only=True)
    funding_source_name = serializers.CharField(source="funding_source.name", read_only=True)
    funding_source_name_am = serializers.CharField(source="funding_source.name_am", read_only=True)
    created_by_id = serializers.IntegerField(read_only=True)
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Expense
        fields = [
            "id", "txn_no", "budget_line", "budget_code", "funding_source", "date", "amount",
            "description",
            "agency_code", "rfw_code", "fiscal_year", "budget_code_code", "budget_code_description",
            "funding_source_code", "funding_source_name", "funding_source_name_am",
            "created_by_id", "created_by_name", "created_at", "updated_at",
        ]
        read_only_fields = ["txn_no"]

    def get_created_by_name(self, obj):
        return user_name(obj.created_by)

    def validate(self, attrs):
        inst = self.instance
        if inst and inst.budget_line.fiscal_year.is_closed:
            raise serializers.ValidationError("This expense belongs to a closed fiscal year.")

        line = attrs.get("budget_line", getattr(inst, "budget_line", None))
        code = attrs.get("budget_code", getattr(inst, "budget_code", None))
        source = attrs.get("funding_source", getattr(inst, "funding_source", None))
        date = attrs.get("date", getattr(inst, "date", None))
        amount = attrs.get("amount", getattr(inst, "amount", None))

        # Lock the line so concurrent postings against it are checked one at a time.
        line = BudgetLine.objects.select_for_update().select_related("fiscal_year").get(pk=line.pk)
        fy = line.fiscal_year
        if fy.is_closed:
            raise serializers.ValidationError("The fiscal year of this budget line is closed.")
        if not (fy.start_date <= date <= fy.end_date):
            raise serializers.ValidationError({
                "date": f"Date must fall inside {fy.name} ({fy.start_date} – {fy.end_date})."
            })

        if settings.BUDGET_ALLOW_OVERSPEND:
            return attrs

        exclude = inst.pk if inst else None
        allocation = line.allocations.filter(budget_code=code).first()
        if not allocation:
            raise serializers.ValidationError({
                "budget_code": f"Code {code.code} has no allocation on this budget line."
            })
        remaining = allocation.amount - committed_on_line(line, budget_code=code, exclude_pk=exclude)
        if amount > remaining:
            raise serializers.ValidationError({
                "amount": f"Exceeds the available allocation for code {code.code} ({fmt(remaining)})."
            })

        funding = line.fundings.filter(funding_source=source).first()
        if not funding or funding.amount <= 0:
            raise serializers.ValidationError({
                "funding_source": f"This budget line has no {source.name} funding."
            })
        remaining_src = funding.amount - committed_on_line(line, funding_source=source, exclude_pk=exclude)
        if amount > remaining_src:
            raise serializers.ValidationError({
                "amount": f"Exceeds the available {source.name} funding ({fmt(remaining_src)})."
            })
        return attrs
