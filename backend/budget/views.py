import csv

import django_filters
from django.db import transaction
from django.db.models import Prefetch
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import generics, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import excel, pdf
from .models import (
    Agency,
    BudgetCode,
    BudgetLine,
    Expense,
    FiscalYear,
    FundingSource,
    ResultsFramework,
)
from django.contrib.auth import get_user_model
from rest_framework.permissions import IsAuthenticated

from .permissions import (
    IsAdminOrManagerOrReadOnly,
    IsManagerOrReadOnly,
    IsOfficerOrReadOnly,
    IsSystemAdmin,
    can_manage,
    can_record,
)
from .serializers import (
    AgencySerializer,
    BudgetCodeSerializer,
    BudgetLineSerializer,
    ExpenseSerializer,
    FiscalYearSerializer,
    FundingSourceSerializer,
    MeSerializer,
    PasswordResetSerializer,
    ResultsFrameworkSerializer,
    UserAdminSerializer,
    fmt,
)
from .services import build_matrix, build_summary, resolve_fiscal_year

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def file_response(content, content_type, name):
    response = HttpResponse(content, content_type=content_type)
    response["Content-Disposition"] = f'attachment; filename="{name}"'
    return response


class MeView(generics.RetrieveAPIView):
    serializer_class = MeSerializer
    permission_classes = [IsAuthenticated]

    def get_object(self):
        return self.request.user


# --------------------------------------------------------------------------- user administration

class UserViewSet(viewsets.ModelViewSet):
    """Administrators: create users, change roles, activate/deactivate and reset passwords."""

    serializer_class = UserAdminSerializer
    permission_classes = [IsSystemAdmin]
    http_method_names = ["get", "post", "patch", "head", "options"]
    pagination_class = None

    def get_queryset(self):
        return get_user_model().objects.prefetch_related("groups").order_by("username")

    @action(detail=True, methods=["post"], url_path="reset-password")
    def reset_password(self, request, pk=None):
        user = self.get_object()
        ser = PasswordResetSerializer(data=request.data, context={"user": user})
        ser.is_valid(raise_exception=True)
        user.set_password(ser.validated_data["password"])
        user.save(update_fields=["password"])
        return Response({"detail": "Password updated."})


# --------------------------------------------------------------------------- master data

class MasterDataViewSet(viewsets.ModelViewSet):
    permission_classes = [IsManagerOrReadOnly]
    filterset_fields = ["is_active"]


class FiscalYearViewSet(MasterDataViewSet):
    queryset = FiscalYear.objects.all()
    serializer_class = FiscalYearSerializer
    filterset_fields = ["is_active", "is_closed"]
    search_fields = ["name"]


class AgencyViewSet(MasterDataViewSet):
    permission_classes = [IsAdminOrManagerOrReadOnly]
    queryset = Agency.objects.all()
    serializer_class = AgencySerializer
    search_fields = ["code", "name", "name_am"]


class ResultsFrameworkViewSet(MasterDataViewSet):
    queryset = ResultsFramework.objects.all()
    serializer_class = ResultsFrameworkSerializer
    search_fields = ["code", "title", "description"]


class BudgetCodeViewSet(MasterDataViewSet):
    queryset = BudgetCode.objects.all()
    serializer_class = BudgetCodeSerializer
    filterset_fields = ["is_active", "category"]
    search_fields = ["code", "category", "description"]


class FundingSourceViewSet(MasterDataViewSet):
    queryset = FundingSource.objects.all()
    serializer_class = FundingSourceSerializer
    search_fields = ["code", "name", "name_am"]


# --------------------------------------------------------------------------- budget lines

class BudgetLineViewSet(viewsets.ModelViewSet):
    permission_classes = [IsManagerOrReadOnly]
    serializer_class = BudgetLineSerializer
    filterset_fields = ["fiscal_year", "agency", "rfw"]
    search_fields = ["agency__code", "agency__name", "rfw__code", "rfw__title", "notes"]

    def get_queryset(self):
        return BudgetLine.objects.select_related("fiscal_year", "agency", "rfw").prefetch_related(
            "fundings__funding_source",
            "allocations__budget_code",
            Prefetch("expenses", queryset=Expense.objects.only(
                "id", "budget_line_id", "budget_code_id", "funding_source_id", "amount")),
        )

    def perform_destroy(self, instance):
        if instance.fiscal_year.is_closed:
            raise ValidationError("This budget line belongs to a closed fiscal year.")
        if instance.expenses.exists():
            raise ValidationError("This budget line has expenses and cannot be deleted.")
        instance.delete()

    @action(detail=False, methods=["post"], url_path="bulk-delete")
    def bulk_delete(self, request):
        """Delete several lines at once. Lines with expenses or in a closed year are skipped and reported."""
        ids = request.data.get("ids")
        if not isinstance(ids, list) or not ids:
            raise ValidationError({"ids": "Give a non-empty list of budget line ids."})
        try:
            ids = {int(i) for i in ids}
        except (TypeError, ValueError):
            raise ValidationError({"ids": "Budget line ids must be numbers."})
        deleted, skipped = 0, []
        with transaction.atomic():
            lines = (BudgetLine.objects.select_for_update(of=("self",))
                     .select_related("fiscal_year", "agency", "rfw").filter(pk__in=ids))
            for line in lines:
                label = f"{line.agency.code} · RFW {line.rfw.code}"
                if line.fiscal_year.is_closed:
                    skipped.append({"id": line.pk, "line": label, "reason": "closed fiscal year"})
                elif line.expenses.exists():
                    skipped.append({"id": line.pk, "line": label, "reason": "has expenses"})
                else:
                    line.delete()
                    deleted += 1
        return Response({"deleted": deleted, "skipped": skipped})

    @action(detail=True, methods=["post"], url_path="set-allocation")
    def set_allocation(self, request, pk=None):
        """Change a single code's allocation (used by inline matrix editing)."""
        line = self.get_object()

        class Input(serializers.Serializer):
            budget_code = serializers.PrimaryKeyRelatedField(queryset=BudgetCode.objects.all())
            amount = serializers.DecimalField(max_digits=16, decimal_places=2, min_value=0)

        data = Input(data=request.data)
        data.is_valid(raise_exception=True)
        code, amount = data.validated_data["budget_code"], data.validated_data["amount"]
        allocations = [
            {"budget_code": a.budget_code_id, "amount": a.amount}
            for a in line.allocations.all() if a.budget_code_id != code.pk
        ]
        allocations.append({"budget_code": code.pk, "amount": amount})
        ser = self.get_serializer(line, data={"allocations": allocations}, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        line = self.get_queryset().get(pk=line.pk)
        return Response(self.get_serializer(line).data)

    @action(detail=False, methods=["get"], url_path="export-xlsx")
    def export_xlsx(self, request):
        fy = resolve_fiscal_year(request.query_params.get("fiscal_year"))
        if not fy:
            raise NotFound("No fiscal year configured.")
        template = request.query_params.get("template") in ("1", "true")
        content = excel.export_matrix(fy, request.query_params.get("agency") or None,
                                      request.query_params.get("rfw") or None, template=template)
        kind = "template" if template else "matrix"
        safe = fy.name.split(" ")[0]
        return file_response(content, XLSX, f"budget_{kind}_{safe}.xlsx")

    @action(detail=False, methods=["post"], url_path="import-xlsx", parser_classes=[MultiPartParser, FormParser])
    def import_xlsx(self, request):
        if not can_manage(request.user):
            raise PermissionDenied("Only budget managers can import budgets.")
        upload = request.FILES.get("file")
        if not upload:
            raise ValidationError({"file": "Choose an .xlsx file to upload."})
        if upload.size > 10 * 1024 * 1024:
            raise ValidationError({"file": "The file is larger than 10 MB."})
        fy = resolve_fiscal_year(request.data.get("fiscal_year"))
        if not fy:
            raise ValidationError({"fiscal_year": "Unknown fiscal year."})
        if fy.is_closed:
            raise ValidationError("This fiscal year is closed.")
        flag = lambda name: str(request.data.get(name, "")).lower() in ("1", "true", "yes")  # noqa: E731
        layout = request.data.get("layout", "template")
        if layout not in excel.LAYOUTS:
            raise ValidationError({"layout": f"Unknown layout '{layout}'."})
        result = excel.import_matrix(fy, upload, dry_run=flag("dry_run"), create_missing=flag("create_missing"),
                                     layout=layout, skip_empty=flag("skip_empty"))
        return Response(result)


# --------------------------------------------------------------------------- expenses

class ExpenseFilter(django_filters.FilterSet):
    fiscal_year = django_filters.NumberFilter(field_name="budget_line__fiscal_year")
    agency = django_filters.NumberFilter(field_name="budget_line__agency")
    rfw = django_filters.NumberFilter(field_name="budget_line__rfw")
    date_from = django_filters.DateFilter(field_name="date", lookup_expr="gte")
    date_to = django_filters.DateFilter(field_name="date", lookup_expr="lte")

    class Meta:
        model = Expense
        fields = ["budget_line", "budget_code", "funding_source"]


class StandardPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 500


class ExpenseViewSet(viewsets.ModelViewSet):
    permission_classes = [IsOfficerOrReadOnly]
    serializer_class = ExpenseSerializer
    filterset_class = ExpenseFilter
    pagination_class = StandardPagination
    search_fields = ["txn_no", "description", "budget_code__code"]
    ordering_fields = ["date", "amount", "txn_no", "created_at"]

    def get_queryset(self):
        return Expense.objects.select_related(
            "budget_line__agency", "budget_line__rfw", "budget_line__fiscal_year",
            "budget_code", "funding_source", "created_by",
        )

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, updated_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(updated_by=self.request.user)

    def perform_destroy(self, instance):
        if instance.budget_line.fiscal_year.is_closed:
            raise ValidationError("This expense belongs to a closed fiscal year.")
        instance.delete()

    @action(detail=False, methods=["get"])
    def export(self, request):
        qs = self.filter_queryset(self.get_queryset())
        stamp = timezone.localdate().isoformat()
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="expense_ledger_{stamp}.csv"'
        response.write("﻿")  # BOM so Excel renders Amharic correctly
        writer = csv.writer(response)
        writer.writerow(["Txn No", "Fiscal Year", "Department", "RFW", "Date", "Budget Code",
                         "Code Description", "Funding Source", "Description", "Amount (ETB)", "Recorded By"])
        for e in qs:
            writer.writerow([
                e.txn_no, e.budget_line.fiscal_year.name, e.budget_line.agency.code,
                e.budget_line.rfw.code, e.date.isoformat(), e.budget_code.code,
                e.budget_code.description, e.funding_source.code, e.description, f"{e.amount:.2f}",
                (e.created_by.get_full_name() or e.created_by.username) if e.created_by else "",
            ])
        return response

    @action(detail=False, methods=["get"], url_path="export-pdf")
    def export_pdf(self, request):
        qs = self.filter_queryset(self.get_queryset()).order_by("date", "id")
        if qs.count() > 5000:
            raise ValidationError("Too many rows for a PDF (max 5,000). Narrow the filters or export CSV.")
        fy = resolve_fiscal_year(request.query_params.get("fiscal_year"))
        p = request.query_params
        parts = []
        if p.get("date_from") or p.get("date_to"):
            parts.append(f"{p.get('date_from') or '…'} – {p.get('date_to') or '…'}")
        if p.get("agency"):
            parts.append(Agency.objects.filter(pk=p["agency"]).values_list("code", flat=True).first() or "")
        if p.get("rfw"):
            parts.append("RFW " + (ResultsFramework.objects.filter(pk=p["rfw"]).values_list("code", flat=True).first() or ""))
        if p.get("search"):
            parts.append(f"“{p['search']}”")
        content = pdf.ledger_report(qs, fy, "  ·  ".join(parts), lang=p.get("lang", "en"))
        return file_response(content, "application/pdf", pdf.filename("expense_ledger"))


# --------------------------------------------------------------------------- reports

class ReportMixin:
    def scope(self, request):
        fy = resolve_fiscal_year(request.query_params.get("fiscal_year"))
        if not fy:
            raise NotFound("No fiscal year configured.")
        return fy, request.query_params.get("agency") or None, request.query_params.get("rfw") or None


class MatrixReportView(ReportMixin, APIView):
    def get(self, request):
        fy, agency, rfw = self.scope(request)
        return Response(build_matrix(fy, agency, rfw))


class SummaryReportView(ReportMixin, APIView):
    def get(self, request):
        fy, agency, rfw = self.scope(request)
        return Response(build_summary(fy, agency, rfw), status=status.HTTP_200_OK)


class ExecutionPdfView(ReportMixin, APIView):
    def get(self, request):
        fy, agency, rfw = self.scope(request)
        content = pdf.execution_report(
            fy, agency, rfw, lang=request.query_params.get("lang", "en"),
            agency_obj=Agency.objects.filter(pk=agency).first() if agency else None,
            rfw_obj=ResultsFramework.objects.filter(pk=rfw).first() if rfw else None,
        )
        return file_response(content, "application/pdf", pdf.filename("budget_execution"))


class LineStatementPdfView(APIView):
    def get(self, request, pk):
        line = BudgetLine.objects.select_related("fiscal_year", "agency", "rfw").filter(pk=pk).first()
        if not line:
            raise NotFound("Budget line not found.")
        content = pdf.line_statement(line, lang=request.query_params.get("lang", "en"))
        return file_response(content, "application/pdf", pdf.filename(f"statement_{line.agency.code}_{line.rfw.code}"))
