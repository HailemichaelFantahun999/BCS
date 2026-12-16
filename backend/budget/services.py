"""Budget calculations shared by serializers, report endpoints, Excel and PDF output.

Terminology
-----------
* spent      – all recorded expenses (an expense counts as soon as it is saved)
* remaining  – allocation (or funding) minus spent; availability checks use this
"""

from collections import defaultdict
from decimal import Decimal

from django.db.models import Sum
from django.db.models.functions import Coalesce, TruncMonth

from .models import (
    BudgetAllocation,
    BudgetCode,
    BudgetLine,
    BudgetLineFunding,
    Expense,
    FiscalYear,
    FundingSource,
)

ZERO = Decimal("0")


def _sum(qs, field="amount"):
    return qs.aggregate(total=Coalesce(Sum(field), ZERO))["total"]


def committed_on_line(line, *, budget_code=None, funding_source=None, exclude_pk=None):
    qs = Expense.objects.filter(budget_line=line)
    if budget_code is not None:
        qs = qs.filter(budget_code=budget_code)
    if funding_source is not None:
        qs = qs.filter(funding_source=funding_source)
    if exclude_pk:
        qs = qs.exclude(pk=exclude_pk)
    return _sum(qs)


def allocation_amount(line, code):
    a = BudgetAllocation.objects.filter(line=line, budget_code=code).first()
    return a.amount if a else ZERO


def resolve_fiscal_year(fiscal_year_id=None):
    if fiscal_year_id:
        return FiscalYear.objects.filter(pk=fiscal_year_id).first()
    return FiscalYear.objects.filter(is_active=True).first() or FiscalYear.objects.first()


def scoped_lines(fiscal_year, agency=None, rfw=None):
    qs = BudgetLine.objects.filter(fiscal_year=fiscal_year)
    if agency:
        qs = qs.filter(agency_id=agency)
    if rfw:
        qs = qs.filter(rfw_id=rfw)
    return qs


def pct(part, whole):
    return round(float(part) / float(whole) * 100, 1) if whole else 0.0


def _grouped(qs, *keys):
    out = defaultdict(lambda: ZERO)
    for row in qs.values(*keys).annotate(total=Sum("amount")):
        out[tuple(row[k] for k in keys) if len(keys) > 1 else row[keys[0]]] = row["total"]
    return out


def build_matrix(fiscal_year, agency=None, rfw=None):
    lines = list(
        scoped_lines(fiscal_year, agency, rfw)
        .select_related("agency", "rfw")
        .prefetch_related("fundings__funding_source", "allocations__budget_code")
    )
    expenses = Expense.objects.filter(budget_line__in=lines)
    spent = _grouped(expenses, "budget_line_id", "budget_code__code")

    rows = []
    for line in lines:
        funding = {f.funding_source.code: f.amount for f in line.fundings.all()}
        allocations = {
            a.budget_code.code: {"allocated": a.amount, "spent": ZERO}
            for a in line.allocations.all()
        }
        for (line_id, code), amount in spent.items():
            if line_id == line.id:
                allocations.setdefault(code, {"allocated": ZERO, "spent": ZERO})["spent"] = amount
        for v in allocations.values():
            v["remaining"] = v["allocated"] - v["spent"]
        total = sum(funding.values(), ZERO)
        total_spent = sum((v["spent"] for v in allocations.values()), ZERO)
        rows.append({
            "id": line.id,
            "agency": {"id": line.agency_id, "code": line.agency.code, "name": line.agency.name,
                       "name_am": line.agency.name_am},
            "rfw": {"id": line.rfw_id, "code": line.rfw.code, "title": line.rfw.title},
            "funding": funding,
            "total": total,
            "allocated": sum((v["allocated"] for v in allocations.values()), ZERO),
            "spent": total_spent,
            "utilization": pct(total_spent, total),
            "allocations": allocations,
        })
    return {
        "fiscal_year": {"id": fiscal_year.id, "name": fiscal_year.name, "is_closed": fiscal_year.is_closed},
        "funding_sources": list(
            FundingSource.objects.filter(is_active=True).values("id", "code", "name", "name_am")
        ),
        "budget_codes": list(
            BudgetCode.objects.filter(is_active=True).values("id", "code", "category", "description")
        ),
        "rows": rows,
    }


def build_summary(fiscal_year, agency=None, rfw=None):
    lines = scoped_lines(fiscal_year, agency, rfw)
    expenses = Expense.objects.filter(budget_line__in=lines)
    fundings = BudgetLineFunding.objects.filter(line__in=lines)
    allocations = BudgetAllocation.objects.filter(line__in=lines)

    total_budget = _sum(fundings)
    total_allocated = _sum(allocations)
    total_spent = _sum(expenses)

    sources = FundingSource.objects.all()
    src_budget = _grouped(fundings, "funding_source__code")
    src_spent = _grouped(expenses, "funding_source__code")
    by_source = []
    for src in sources:
        b, s = src_budget[src.code], src_spent[src.code]
        if b or s:
            by_source.append({"code": src.code, "name": src.name, "name_am": src.name_am, "budget": b,
                              "spent": s, "remaining": b - s, "utilization": pct(s, b)})

    code_alloc = _grouped(allocations, "budget_code__code")
    code_spent = _grouped(expenses, "budget_code__code")
    by_code = []
    cat = defaultdict(lambda: {"allocated": ZERO, "spent": ZERO})
    for bc in BudgetCode.objects.filter(code__in=set(code_alloc) | set(code_spent)):
        a, s = code_alloc[bc.code], code_spent[bc.code]
        by_code.append({"code": bc.code, "description": bc.description, "category": bc.category,
                        "allocated": a, "spent": s, "remaining": a - s,
                        "utilization": pct(s, a)})
        cat[bc.category]["allocated"] += a
        cat[bc.category]["spent"] += s
    by_category = [{"category": k, **v, "remaining": v["allocated"] - v["spent"],
                    "utilization": pct(v["spent"], v["allocated"])}
                   for k, v in sorted(cat.items(), key=lambda kv: -kv[1]["allocated"])]

    ag_budget = _grouped(fundings, "line__agency__code")
    ag_spent = _grouped(expenses, "budget_line__agency__code")
    by_agency = [{"code": c, "budget": ag_budget[c], "spent": ag_spent[c],
                  "remaining": ag_budget[c] - ag_spent[c], "utilization": pct(ag_spent[c], ag_budget[c])}
                 for c in sorted(set(ag_budget) | set(ag_spent))]

    monthly = [{"month": r["m"].strftime("%Y-%m"), "spent": r["t"]} for r in
               expenses.annotate(m=TruncMonth("date")).values("m").annotate(t=Sum("amount")).order_by("m")]

    return {
        "fiscal_year": {"id": fiscal_year.id, "name": fiscal_year.name},
        "totals": {
            "budget": total_budget,
            "allocated": total_allocated,
            "unallocated": total_budget - total_allocated,
            "spent": total_spent,
            "remaining": total_budget - total_spent,
            "utilization": pct(total_spent, total_budget),
            "line_count": lines.count(),
            "expense_count": expenses.count(),
        },
        "by_source": by_source,
        "by_category": by_category,
        "by_code": sorted(by_code, key=lambda r: r["code"]),
        "by_agency": by_agency,
        "monthly": monthly,
    }
