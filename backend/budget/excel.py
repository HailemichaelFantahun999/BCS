"""Excel export / import of the budget matrix.

Sheet layout (row 1 = headers, one budget line per row):

    Department | RFW | <funding source codes…> | Total | <budget codes…>

Funding columns are matched by funding-source code, English name or Amharic name;
budget-code columns by their code. Amharic headers from the original matrix
(ፈፃሚ አካል, ድምፅ, and funding-source names in Amharic) are understood too.
Only columns present in the sheet are changed on existing lines.

The institute's annual plan workbook ("AHRI 2019 annual plan") is imported with
layout="annual_plan": columns A–U are ignored and V → end are read (targets, agency,
RFW, required budget, funding, gap, partner sources and budget-code allocations).
"""

import io
import re
from decimal import Decimal, InvalidOperation

from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import column_index_from_string, get_column_letter

from .models import Agency, BudgetCode, BudgetLine, FundingSource, ResultsFramework
from .services import ZERO, build_matrix

AGENCY_HEADERS = {"department", "department code", "agency", "agency code", "executing agency", "ፈፃሚ አካል", "ፈጻሚ አካል"}
RFW_HEADERS = {"rfw", "rfw code"}
TOTAL_HEADERS = {"total", "ድምፅ", "ድምፅ (total)", "ድምር"}

NAVY = "1E2D89"
HEAD_FILL = PatternFill("solid", fgColor=NAVY)
CODE_FILL = PatternFill("solid", fgColor="EEF3FF")
TOTAL_FILL = PatternFill("solid", fgColor="DBE5FE")
THIN = Side(style="thin", color="CBD5E1")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
MONEY_FMT = "#,##0.00"


def _norm(value):
    return re.sub(r"\s+", " ", str(value or "")).strip().lower()


def _style_header(cell, fill=HEAD_FILL, color="FFFFFF"):
    cell.font = Font(bold=True, color=color)
    cell.fill = fill
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    cell.border = BORDER


# --------------------------------------------------------------------------- export

def _span(codes):
    if not codes:
        return "none set up yet"
    return codes[0]["code"] if len(codes) == 1 else f"{codes[0]['code']} … {codes[-1]['code']}"


def export_matrix(fiscal_year, agency=None, rfw=None, template=False):
    matrix = build_matrix(fiscal_year, agency, rfw)
    sources = matrix["funding_sources"]
    codes = matrix["budget_codes"]
    rows = [] if template else matrix["rows"]

    wb = Workbook()
    ws = wb.active
    ws.title = "Budget"

    def write_sheet(sheet, value_of):
        headers = ["Department", "RFW"] + [s["code"] for s in sources] + ["Total"] + [c["code"] for c in codes]
        for col, h in enumerate(headers, 1):
            cell = sheet.cell(row=1, column=col, value=h)
            is_code = col > len(sources) + 3
            _style_header(cell, CODE_FILL if is_code else HEAD_FILL, NAVY if is_code else "FFFFFF")
        first_src, last_src = 3, 2 + len(sources)
        total_col = last_src + 1
        for r, row in enumerate(rows, 2):
            sheet.cell(row=r, column=1, value=row["agency"]["code"]).font = Font(bold=True)
            sheet.cell(row=r, column=2, value=row["rfw"]["code"])
            for i, s in enumerate(sources):
                v = row["funding"].get(s["code"])
                sheet.cell(row=r, column=first_src + i, value=float(v) if v else None)
            for j, c in enumerate(codes):
                v = value_of(row, c["code"])
                sheet.cell(row=r, column=total_col + 1 + j, value=float(v) if v else None)
        last_row = max(len(rows) + 1, 30 if template else 1)
        for r in range(2, last_row + 1):
            if sources:
                cell = sheet.cell(row=r, column=total_col,
                                  value=f"=SUM({get_column_letter(first_src)}{r}:{get_column_letter(last_src)}{r})")
                cell.fill = TOTAL_FILL
                cell.font = Font(bold=True)
            for col in range(1, len(headers) + 1):
                sheet.cell(row=r, column=col).border = BORDER
                if col >= first_src:
                    sheet.cell(row=r, column=col).number_format = MONEY_FMT
        sheet.column_dimensions["A"].width = 14
        sheet.column_dimensions["B"].width = 12
        for col in range(first_src, len(headers) + 1):
            sheet.column_dimensions[get_column_letter(col)].width = 15
        sheet.freeze_panes = "C2"
        sheet.row_dimensions[1].height = 24

    write_sheet(ws, lambda row, code: (row["allocations"].get(code) or {}).get("allocated"))

    if not template:
        spent = wb.create_sheet("Spent")
        write_sheet(spent, lambda row, code: (row["allocations"].get(code) or {}).get("spent"))

    ref = wb.create_sheet("Budget codes")
    for col, h in enumerate(["Code", "Category", "Description"], 1):
        _style_header(ref.cell(row=1, column=col, value=h))
    for r, c in enumerate(codes, 2):
        ref.cell(row=r, column=1, value=c["code"])
        ref.cell(row=r, column=2, value=c["category"])
        ref.cell(row=r, column=3, value=c["description"])
    ref.column_dimensions["A"].width = 10
    ref.column_dimensions["B"].width = 24
    ref.column_dimensions["C"].width = 44

    info = wb.create_sheet("Instructions")
    lines = [
        f"Budget matrix — {fiscal_year.name}",
        "",
        "• One row per budget line (Department + RFW). Department and RFW codes must exist, or tick",
        "  'Create missing departments / RFW codes' when importing.",
        f"• Funding columns ({', '.join(s['code'] for s in sources) or 'none set up yet'}) hold the amount per funding source.",
        f"• Budget-code columns ({_span(codes)}) hold the allocation per code. Leave blank for none.",
        "• Total is calculated; it is ignored on import if empty, and must match if filled.",
        "• Allocations may not exceed total funding, nor go below what is already spent.",
        "• You may delete columns you don't use; only columns present are changed.",
    ]
    for r, text in enumerate(lines, 1):
        info.cell(row=r, column=1, value=text).font = Font(bold=(r == 1), size=13 if r == 1 else 11)
    info.column_dimensions["A"].width = 100

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# --------------------------------------------------------------------------- import
#
# Two layouts are supported:
#   * "template"     – this system's own export/template (headers in row 1, read from column A)
#   * "annual_plan"  – the institute's annual plan workbook: headers spread over rows 2-4,
#                      planning columns A–U are ignored and only columns V → end are read.
# The header row is detected automatically in both cases.

LAYOUTS = {"template": "A", "annual_plan": "V"}

PLAN_FIELDS = {
    "target_sene": {"ሰ", "ሰኔ", "sene", "sene target"},
    "target_q4": {"ዒላማ", "q4 target", "4th quarter target"},
    "target_annual": {"የአመቱ አጠቃላይ ዒላማ", "annual target"},
    "required_budget": {"የሚያስፈልግ በጀት", "required budget"},
    "funding_gap": {"ክፍተት", "gap", "funding gap"},
    "partner_sources": {"ምንጭ", "source", "partner source", "partner sources"},
}
NUMERIC_PLAN_FIELDS = {"target_sene", "target_q4", "target_annual", "required_budget", "funding_gap"}
SOURCE_N = re.compile(r"^source\s*(\d+)", re.IGNORECASE)
DEFAULT_ANNUAL_PLAN_SOURCES = [
    ("GOVT", "Government", "ከመንግስት የተገኘ", 1),
    ("PARTNER", "Partner Organization", "ከአጋር ድርጅት", 2),
    ("SDG", "SDG Pool Fund", "SDG", 3),
]
HEADER_SCAN_ROWS = 12
# A header that looks like a government expenditure code (e.g. 6111, "6213 ") is a budget-code column,
# even when that code is not set up yet; it is then created on import (create_missing) or reported.
CODE_HEADER = re.compile(r"^6\d{3}$")
CODE_CATEGORIES = {
    "611": "Salaries & wages", "612": "Allowances", "613": "Pension contributions",
    "621": "Materials & supplies", "622": "Materials & supplies", "623": "Travel & entertainment",
    "624": "Maintenance & repair", "625": "Contracted services & utilities", "627": "Training",
    "631": "Fixed assets", "632": "Construction",
}


class _Rollback(Exception):
    pass


def _number(value, places="0.01"):
    """Parse numbers typed in many ways: 1600000, '4731000\\n', '2.800,000.00', '1,200,000', 'ETB 5,000'."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"'{value}' is not a number")
    if isinstance(value, (int, float, Decimal)):
        return Decimal(str(value)).quantize(Decimal(places))
    text = str(value).replace("ETB", "").replace("ብር", "").replace(" ", "").strip()
    if not text or text in {"-", "–", "—"}:
        return None
    negative = text.startswith("-")
    digits = text.lstrip("-").replace(" ", "")
    if not re.fullmatch(r"[\d.,]+", digits):
        raise ValueError(f"'{str(value).strip()}' is not a number")
    # A trailing separator followed by exactly 1-2 digits is the decimal part; every other
    # '.' or ',' is a thousands separator (handles 2.800,000.00 and 3.280000.00).
    m = re.fullmatch(r"(.*?)[.,](\d{1,2})", digits)
    whole, frac = (m.group(1), m.group(2)) if m and re.search(r"\d", m.group(1) or "") else (digits, "")
    whole = re.sub(r"[.,]", "", whole)
    if not whole and not frac:
        raise ValueError(f"'{value}' is not a number")
    result = Decimal(f"{whole or '0'}.{frac or '0'}").quantize(Decimal(places))
    return -result if negative else result


def _money(value):
    v = _number(value)
    return ZERO if v is None else v


def _code_text(value):
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip() if value is not None else ""


def _flatten(errors):
    if isinstance(errors, dict):
        return [m for v in errors.values() for m in _flatten(v)]
    if isinstance(errors, list):
        return [m for e in errors for m in _flatten(e)]
    return [str(errors)]


def _find_header(ws, start_col):
    """Return (sheet, header_row_index, {col_index: label}) for the first sheet that has Agency + RFW headers.

    Labels come from the header row, falling back to the next two rows for columns whose
    label sits in a merged sub-header (e.g. quarterly target columns).
    """
    rows = [list(row) for row in ws.iter_rows(min_row=1, max_row=HEADER_SCAN_ROWS, values_only=True)]
    for idx, row in enumerate(rows):
        keys = {_norm(v) for v in row[start_col - 1:] if v not in (None, "")}
        if not (keys & AGENCY_HEADERS and keys & RFW_HEADERS):
            continue
        agency_col = next(i for i in range(start_col - 1, len(row)) if _norm(row[i]) in AGENCY_HEADERS)
        # Sub-header rows directly below (no agency value) may hold labels of merged header cells.
        sub_rows = []
        for r in rows[idx + 1: idx + 3]:
            if agency_col < len(r) and r[agency_col] not in (None, ""):
                break
            sub_rows.append(r)
        labels = {}
        width = max(len(r) for r in rows)
        for col in range(start_col - 1, width):
            for r in (row, *sub_rows):
                if col < len(r) and r[col] not in (None, ""):
                    labels[col] = r[col]
                    break
        return idx + 1, labels
    return None, None


def import_matrix(fiscal_year, upload, *, dry_run=True, create_missing=False, layout="template", skip_empty=False):
    from .serializers import BudgetLineSerializer  # avoid import cycle

    start_letter = LAYOUTS.get(layout, "A")
    start_col = column_index_from_string(start_letter)

    try:
        wb = load_workbook(upload, data_only=True, read_only=True)
    except Exception:
        return {"ok": False, "committed": False, "error": "The file is not a valid .xlsx workbook.", "rows": []}

    candidates = ([wb["Budget"]] if "Budget" in wb.sheetnames else []) + list(wb.worksheets)
    ws = header_row = labels = None
    for sheet in candidates:
        if getattr(sheet, "sheet_state", "visible") != "visible":
            continue
        header_row, labels = _find_header(sheet, start_col)
        if header_row:
            ws = sheet
            break
    if not ws:
        return {"ok": False, "committed": False, "rows": [],
                "error": (f"No sheet has 'Department' (ፈፃሚ አካል) and 'RFW' column headers"
                          f"{'' if start_letter == 'A' else f' at or after column {start_letter}'}.")}

    if layout == "annual_plan":
        FundingSource.objects.filter(code="WB").delete()
        for code, name, name_am, order in DEFAULT_ANNUAL_PLAN_SOURCES:
            FundingSource.objects.get_or_create(code=code, defaults={"name": name, "name_am": name_am, "sort_order": order})

    sources = list(FundingSource.objects.all())
    source_alias = {}
    for s in sources:
        for alias in (s.code, s.name, s.name_am):
            if alias:
                source_alias[_norm(alias)] = s
    codes = {c.code: c for c in BudgetCode.objects.all()}

    col_agency = col_rfw = col_total = None
    col_sources, col_codes, col_plan, col_breakdown, unknown = {}, {}, {}, {}, []
    new_codes = {}  # col index -> code text of budget-code columns not set up yet
    for idx, h in sorted(labels.items()):
        key = _norm(h)
        letter = get_column_letter(idx + 1)
        if key in AGENCY_HEADERS and col_agency is None:
            col_agency = idx
        elif key in RFW_HEADERS and col_rfw is None:
            col_rfw = idx
        elif key in TOTAL_HEADERS and col_total is None:
            col_total = idx
        elif key in source_alias and source_alias[key] not in col_sources.values():
            col_sources[idx] = source_alias[key]
        elif _code_text(h) in codes and codes[_code_text(h)] not in col_codes.values():
            col_codes[idx] = codes[_code_text(h)]
        elif CODE_HEADER.match(_code_text(h)) and _code_text(h) not in new_codes.values():
            new_codes[idx] = _code_text(h)
        elif SOURCE_N.match(key):
            col_breakdown[idx] = str(h).strip()
        else:
            field = next((f for f, names in PLAN_FIELDS.items() if key in names and f not in col_plan.values()), None)
            if field:
                col_plan[idx] = field
            else:
                unknown.append(f"{letter}: {str(h).strip()}")
    if col_agency is None or col_rfw is None:
        return {"ok": False, "committed": False, "rows": [],
                "error": "The header row must contain 'Department' and 'RFW' columns."}
    if new_codes and not create_missing:
        return {"ok": False, "committed": False, "rows": [],
                "error": (f"Budget code(s) {', '.join(sorted(new_codes.values()))} are not set up yet. Add them under "
                          f"Master data, or tick 'Create missing' to create them during the import.")}

    mapping = {
        "sheet": ws.title,
        "header_row": header_row,
        "first_column": start_letter,
        "agency": get_column_letter(col_agency + 1),
        "rfw": get_column_letter(col_rfw + 1),
        "funding": {s.code: get_column_letter(i + 1) for i, s in col_sources.items()},
        "codes": len(col_codes) + len(new_codes),
        "new_codes": sorted(new_codes.values()),
        "plan_fields": {f: get_column_letter(i + 1) for i, f in col_plan.items()},
        "partner_breakdown": len(col_breakdown),
    }

    results, skipped_empty = [], 0
    has_errors = False
    try:
        with transaction.atomic():
            for idx, code in new_codes.items():
                col_codes[idx] = BudgetCode.objects.create(
                    code=code, category=CODE_CATEGORIES.get(code[:3], "Other"),
                    description=f"Code {code} (added by Excel import — edit the description under Master data)")
            for row_no, values in enumerate(ws.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
                values = list(values)
                get = lambda i: values[i] if i is not None and i < len(values) else None  # noqa: E731
                agency_code = _code_text(get(col_agency))
                rfw_code = _code_text(get(col_rfw))
                if not agency_code and not rfw_code:
                    continue  # blank, sub-header, total and summary rows
                result = {"row": row_no, "agency": agency_code, "rfw": rfw_code, "action": None,
                          "total": ZERO, "allocated": ZERO, "errors": [], "warnings": []}

                def parse(i, label, strict=True):
                    try:
                        return _number(get(i))
                    except ValueError as exc:
                        (result["errors"] if strict else result["warnings"]).append(f"{label}: {exc}")
                        return None

                fundings = {s: parse(i, f"{s.code} ({get_column_letter(i + 1)})") or ZERO for i, s in col_sources.items()}
                allocations = {c: parse(i, f"{c.code} ({get_column_letter(i + 1)})") or ZERO for i, c in col_codes.items()}
                for label, amount in [*((s.code, v) for s, v in fundings.items()), *((c.code, v) for c, v in allocations.items())]:
                    if amount < 0:
                        result["errors"].append(f"{label}: negative amount {amount:,.2f}.")
                plan = {}
                for i, field in col_plan.items():
                    if field in NUMERIC_PLAN_FIELDS:
                        plan[field] = parse(i, f"{labels[i]} ({get_column_letter(i + 1)})", strict=False)
                    else:
                        plan[field] = str(get(i)).strip() if get(i) not in (None, "") else ""
                breakdown = []
                for i, label in col_breakdown.items():
                    amount = parse(i, f"{label} ({get_column_letter(i + 1)})", strict=False)
                    if amount:
                        breakdown.append({"label": label, "amount": float(amount)})
                if col_breakdown:
                    plan["partner_breakdown"] = breakdown

                if not agency_code or not rfw_code:
                    result["errors"].append("Department and RFW are both required.")
                if result["errors"]:
                    has_errors = True
                    results.append(result)
                    continue

                if skip_empty and not any(fundings.values()) and not any(allocations.values()):
                    skipped_empty += 1
                    continue
                results.append(result)

                agency = Agency.objects.filter(code__iexact=agency_code).first()
                if not agency:
                    agency = Agency.objects.create(code=agency_code, name=agency_code)

                rfw = ResultsFramework.objects.filter(code__iexact=rfw_code).first()
                if not rfw and create_missing:
                    rfw = ResultsFramework.objects.create(code=rfw_code)
                if not rfw:
                    result["errors"].append(f"Unknown RFW code '{rfw_code}'.")
                if result["errors"]:
                    has_errors = True
                    continue

                line = BudgetLine.objects.filter(fiscal_year=fiscal_year, agency=agency, rfw=rfw).first()
                if layout == "annual_plan":
                    merged_f = fundings
                else:
                    merged_f = {f.funding_source: f.amount for f in line.fundings.all()} if line else {}
                    merged_f.update(fundings)

                merged_a = {a.budget_code: a.amount for a in line.allocations.all()} if line else {}
                merged_a.update(allocations)
                total = sum(merged_f.values(), ZERO)
                result["total"] = total
                result["allocated"] = sum(merged_a.values(), ZERO)
                result["fundings"] = {s.code: v for s, v in fundings.items()}

                if col_total is not None:
                    try:
                        stated = _number(get(col_total))
                    except ValueError:
                        stated = None
                    if stated is not None and abs(stated - total) > Decimal("0.01"):
                        result["warnings"].append(
                            f"Total column says {stated:,.2f} but the funding columns add up to {total:,.2f}; "
                            f"the funding columns are used.")

                payload = {
                    "fiscal_year": fiscal_year.pk, "agency": agency.pk, "rfw": rfw.pk,
                    "notes": line.notes if line else "",
                    "fundings": [{"funding_source": s.pk, "amount": v} for s, v in merged_f.items()],
                    "allocations": [{"budget_code": c.pk, "amount": v} for c, v in merged_a.items()],
                }
                ser = BudgetLineSerializer(line, data=payload)
                try:
                    with transaction.atomic():
                        if ser.is_valid():
                            saved = ser.save()
                            if plan:
                                for field, value in plan.items():
                                    setattr(saved, field, value)
                                saved.save(update_fields=[*plan.keys(), "updated_at"])
                            result["action"] = "update" if line else "create"
                        else:
                            result["errors"].extend(_flatten(ser.errors))
                except Exception as exc:  # pragma: no cover - defensive
                    result["errors"].append(str(exc))
                if result["errors"]:
                    has_errors = True
            if dry_run or has_errors:
                raise _Rollback
    except _Rollback:
        pass

    committed = not dry_run and not has_errors
    return {
        "ok": not has_errors,
        "committed": committed,
        "error": None if not has_errors else "Fix the rows marked with errors and upload again.",
        "ignored_columns": unknown,
        "mapping": mapping,
        "summary": {
            "rows": len(results),
            "create": sum(1 for r in results if r["action"] == "create"),
            "update": sum(1 for r in results if r["action"] == "update"),
            "errors": sum(1 for r in results if r["errors"]),
            "warnings": sum(1 for r in results if r["warnings"]),
            "skipped_empty": skipped_empty,
            "budget": sum((r["total"] for r in results), ZERO),
            "allocated": sum((r["allocated"] for r in results), ZERO),
            "by_source": {
                s.code: sum((r.get("fundings", {}).get(s.code, ZERO) for r in results), ZERO)
                for s in col_sources.values()
            },
        },
        "rows": results,
    }
