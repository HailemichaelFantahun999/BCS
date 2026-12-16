from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models

MONEY = {"max_digits": 16, "decimal_places": 2}


class TimeStamped(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class FiscalYear(TimeStamped):
    """Ethiopian fiscal year, e.g. "2019 E.C. (2026/27)" running Hamle 1 – Sene 30."""

    name = models.CharField(max_length=60, unique=True)
    start_date = models.DateField()
    end_date = models.DateField()
    is_active = models.BooleanField(default=False, help_text="The default year shown in the app.")
    is_closed = models.BooleanField(default=False, help_text="Closed years are read-only.")

    class Meta:
        ordering = ["-start_date"]

    def __str__(self):
        return self.name

    def clean(self):
        if self.start_date and self.end_date and self.start_date >= self.end_date:
            raise ValidationError({"end_date": "End date must be after start date."})

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.is_active:
            FiscalYear.objects.exclude(pk=self.pk).filter(is_active=True).update(is_active=False)


class Agency(TimeStamped):
    """Executing body (ፈፃሚ አካል)."""

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=200)
    name_am = models.CharField("Name (Amharic)", max_length=200, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]
        verbose_name_plural = "agencies"

    def __str__(self):
        return self.code


class ResultsFramework(TimeStamped):
    """RFW (results framework) code such as 1.1.26."""

    code = models.CharField(max_length=30, unique=True)
    title = models.CharField(max_length=255, blank=True)
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]
        verbose_name = "RFW code"
        verbose_name_plural = "RFW codes"

    def __str__(self):
        return self.code


class BudgetCode(TimeStamped):
    """Government chart-of-accounts expenditure code (6111 – 6315)."""

    code = models.CharField(max_length=10, unique=True)
    category = models.CharField(max_length=100)
    description = models.CharField(max_length=255)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]

    def __str__(self):
        return f"{self.code} – {self.description}"


class FundingSource(TimeStamped):
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=100)
    name_am = models.CharField("Name (Amharic)", max_length=100, blank=True)
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["sort_order", "code"]

    def __str__(self):
        return self.code


class BudgetLine(TimeStamped):
    """One row of the budget matrix: an agency's budget for an RFW in a fiscal year."""

    fiscal_year = models.ForeignKey(FiscalYear, on_delete=models.PROTECT, related_name="budget_lines")
    agency = models.ForeignKey(Agency, on_delete=models.PROTECT, related_name="budget_lines")
    rfw = models.ForeignKey(ResultsFramework, on_delete=models.PROTECT, related_name="budget_lines")
    notes = models.TextField(blank=True)

    # Annual-plan details (imported from the plan workbook, columns V onward).
    target_sene = models.DecimalField("Sene (month 12) target", max_digits=16, decimal_places=4, null=True, blank=True)
    target_q4 = models.DecimalField("Q4 target", max_digits=16, decimal_places=4, null=True, blank=True)
    target_annual = models.DecimalField("Annual target", max_digits=16, decimal_places=4, null=True, blank=True)
    required_budget = models.DecimalField(**MONEY, null=True, blank=True)
    funding_gap = models.DecimalField(**MONEY, null=True, blank=True)
    partner_sources = models.TextField("Partner source(s)", blank=True)
    partner_breakdown = models.JSONField(
        default=list, blank=True, help_text='Partner amounts per source, e.g. [{"label": "Source 1", "amount": 650000}]'
    )

    class Meta:
        ordering = ["agency__code", "rfw__code"]
        constraints = [
            models.UniqueConstraint(fields=["fiscal_year", "agency", "rfw"], name="uniq_budget_line")
        ]

    def __str__(self):
        return f"{self.agency.code} · {self.rfw.code} ({self.fiscal_year.name})"

    @property
    def total_funding(self):
        return sum((f.amount for f in self.fundings.all()), Decimal("0"))

    @property
    def total_allocated(self):
        return sum((a.amount for a in self.allocations.all()), Decimal("0"))


class BudgetLineFunding(models.Model):
    line = models.ForeignKey(BudgetLine, on_delete=models.CASCADE, related_name="fundings")
    funding_source = models.ForeignKey(FundingSource, on_delete=models.PROTECT, related_name="+")
    amount = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0"))])

    class Meta:
        ordering = ["funding_source__sort_order"]
        constraints = [
            models.UniqueConstraint(fields=["line", "funding_source"], name="uniq_line_funding")
        ]


class BudgetAllocation(models.Model):
    line = models.ForeignKey(BudgetLine, on_delete=models.CASCADE, related_name="allocations")
    budget_code = models.ForeignKey(BudgetCode, on_delete=models.PROTECT, related_name="allocations")
    amount = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0"))])

    class Meta:
        ordering = ["budget_code__code"]
        constraints = [
            models.UniqueConstraint(fields=["line", "budget_code"], name="uniq_line_allocation")
        ]


class Expense(TimeStamped):
    """A recorded payment. It counts against the budget as soon as it is saved (no approval step)."""

    txn_no = models.CharField(max_length=20, unique=True, blank=True, editable=False)
    budget_line = models.ForeignKey(BudgetLine, on_delete=models.PROTECT, related_name="expenses")
    budget_code = models.ForeignKey(BudgetCode, on_delete=models.PROTECT, related_name="expenses")
    funding_source = models.ForeignKey(FundingSource, on_delete=models.PROTECT, related_name="expenses")
    date = models.DateField(db_index=True)
    amount = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0.01"))])
    description = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-date", "-id"]

    def __str__(self):
        return self.txn_no or f"Expense #{self.pk}"

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if not self.txn_no:
            self.txn_no = f"TXN-{self.pk:06d}"
            Expense.objects.filter(pk=self.pk).update(txn_no=self.txn_no)
