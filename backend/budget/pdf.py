"""PDF reports (ReportLab): budget execution summary, expense ledger and budget-line statement.

Ethiopic text is rendered with Noto Sans Ethiopic; Latin text with Noto Sans.
Runs of Ethiopic characters are wrapped in <font> tags so mixed strings work.
"""

import io
import os
import re
from datetime import datetime
from decimal import Decimal
from xml.sax.saxutils import escape

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)

from .models import Expense
from .services import ZERO, build_matrix, build_summary, pct

# --------------------------------------------------------------------------- fonts

FONT_DIRS = ["/usr/share/fonts/truetype/noto", "/usr/share/fonts/noto", os.path.join(os.path.dirname(__file__), "fonts")]
LATIN, LATIN_BOLD, ETHIOPIC, ETHIOPIC_BOLD = "Helvetica", "Helvetica-Bold", "Helvetica", "Helvetica-Bold"


def _register_fonts():
    global LATIN, LATIN_BOLD, ETHIOPIC, ETHIOPIC_BOLD
    wanted = {
        "Noto": "NotoSans-Regular.ttf", "Noto-Bold": "NotoSans-Bold.ttf",
        "NotoEth": "NotoSansEthiopic-Regular.ttf", "NotoEth-Bold": "NotoSansEthiopic-Bold.ttf",
    }
    found = {}
    for name, file in wanted.items():
        for d in FONT_DIRS:
            path = os.path.join(d, file)
            if os.path.exists(path):
                pdfmetrics.registerFont(TTFont(name, path))
                found[name] = True
                break
    if found.get("Noto") and found.get("Noto-Bold"):
        LATIN, LATIN_BOLD = "Noto", "Noto-Bold"
        pdfmetrics.registerFontFamily("Noto", normal="Noto", bold="Noto-Bold", italic="Noto", boldItalic="Noto-Bold")
    if found.get("NotoEth"):
        ETHIOPIC = "NotoEth"
        ETHIOPIC_BOLD = "NotoEth-Bold" if found.get("NotoEth-Bold") else "NotoEth"


_register_fonts()

ETH_RE = re.compile(r"([ሀ-᎟ⶀ-⷟꬀-꬯]+(?:[\s፠-፨]+[ሀ-᎟ⶀ-⷟꬀-꬯]+)*)")

# --------------------------------------------------------------------------- styles

NAVY = colors.HexColor("#1e2d89")
INK = colors.HexColor("#0f172a")
MUTED = colors.HexColor("#64748b")
LINE = colors.HexColor("#e2e8f0")
ZEBRA = colors.HexColor("#f8fafc")
HEAD_BG = colors.HexColor("#eef3ff")

LOGO_PATH = os.path.join(os.path.dirname(__file__), "assets", "ahri-logo.png")
LOGO_RATIO = 214 / 155  # width / height of the logo image


def _style(name, size=8.5, bold=False, color=INK, align=None, leading=None):
    s = ParagraphStyle(name, fontName=LATIN_BOLD if bold else LATIN, fontSize=size,
                       leading=leading or size * 1.3, textColor=color)
    if align:
        s.alignment = align
    return s


S = {
    "title": _style("title", 16, True, NAVY, leading=20),
    "subtitle": _style("subtitle", 9, color=MUTED),
    "h2": _style("h2", 11, True, INK, leading=15),
    "cell": _style("cell"),
    "cell_b": _style("cell_b", bold=True),
    "num": _style("num", align=TA_RIGHT),
    "num_b": _style("num_b", bold=True, align=TA_RIGHT),
    "head": _style("head", 7.5, True, NAVY),
    "head_r": _style("head_r", 7.5, True, NAVY, align=TA_RIGHT),
    "kpi_label": _style("kpi_label", 7.5, color=MUTED),
    "kpi_value": _style("kpi_value", 12, True, INK, leading=15),
    "small": _style("small", 7.5, color=MUTED),
}


def P(text, style="cell"):
    """Paragraph with automatic Ethiopic font switching."""
    st = S[style]
    raw = escape("" if text is None else str(text))
    eth_font = ETHIOPIC_BOLD if st.fontName == LATIN_BOLD else ETHIOPIC
    if ETHIOPIC != LATIN:
        raw = ETH_RE.sub(lambda m: f'<font name="{eth_font}">{m.group(1)}</font>', raw)
    return Paragraph(raw, st)


def money(v):
    return f"{Decimal(v or 0):,.2f}"


# --------------------------------------------------------------------------- labels (en / am)

LABELS = {
    "en": {
        "system": "Budget Control System", "generated": "Generated", "page": "Page", "fy": "Fiscal year",
        "scope": "Scope", "all": "All", "agency": "Department", "rfw": "RFW",
        "exec_title": "Budget Execution Report", "ledger_title": "Expense Ledger Report",
        "line_title": "Budget Line Statement",
        "budget": "Approved budget", "spent": "Expenditure",
        "remaining": "Remaining", "execution": "Execution", "allocated": "Allocated",
        "by_source": "By funding source", "by_category": "By expenditure category", "by_agency": "By department",
        "by_code": "By budget code", "source": "Funding source", "category": "Category", "code": "Code",
        "description": "Description", "total": "Total", "txn": "Transaction", "date": "Date",
        "amount": "Amount (ETB)",
        "funding": "Funding", "allocations": "Allocations", "expenses": "Expenses",
        "from": "From", "to": "To", "reason": "Reason", "none": "No records.", "filters": "Filters",
        "count": "Transactions", "lines": "Budget lines",
        "prepared": "Prepared by", "checked": "Checked by", "approved_by": "Approved by",
    },
    "am": {
        "system": "የበጀት ቁጥጥር ሥርዓት", "generated": "የተዘጋጀበት", "page": "ገጽ", "fy": "በጀት ዓመት",
        "scope": "ወሰን", "all": "ሁሉም", "agency": "ፈፃሚ አካል", "rfw": "RFW",
        "exec_title": "የበጀት አፈጻጸም ሪፖርት", "ledger_title": "የወጪ መዝገብ ሪፖርት",
        "line_title": "የበጀት መስመር መግለጫ",
        "budget": "የፀደቀ በጀት", "spent": "ወጪ",
        "remaining": "ቀሪ", "execution": "አፈጻጸም", "allocated": "የተመደበ",
        "by_source": "በገንዘብ ምንጭ", "by_category": "በወጪ ምድብ", "by_agency": "በፈፃሚ አካል",
        "by_code": "በበጀት ኮድ", "source": "የገንዘብ ምንጭ", "category": "ምድብ", "code": "ኮድ",
        "description": "መግለጫ", "total": "ድምር", "txn": "ግብይት", "date": "ቀን",
        "amount": "መጠን (ብር)",
        "funding": "የገንዘብ ምንጭ", "allocations": "ድልድል", "expenses": "ወጪዎች",
        "from": "ከ", "to": "ወደ", "reason": "ምክንያት", "none": "ምንም መዝገብ የለም።", "filters": "ማጣሪያዎች",
        "count": "ግብይቶች", "lines": "የበጀት መስመሮች",
        "prepared": "ያዘጋጀው", "checked": "ያረጋገጠው", "approved_by": "ያፀደቀው",
    },
}


def labels(lang):
    return LABELS.get(lang, LABELS["en"])



# --------------------------------------------------------------------------- building blocks


def _table(header, rows, widths, num_cols=(), total_row=None):
    data = [[P(h, "head_r" if i in num_cols else "head") for i, h in enumerate(header)]]
    for r in rows:
        data.append([c if isinstance(c, Paragraph) else P(c, "num" if i in num_cols else "cell")
                     for i, c in enumerate(r)])
    if total_row:
        data.append([c if isinstance(c, Paragraph) else P(c, "num_b" if i in num_cols else "cell_b")
                     for i, c in enumerate(total_row)])
    t = Table(data, colWidths=widths, repeatRows=1, hAlign="LEFT")
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), HEAD_BG),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, NAVY),
        ("LINEBELOW", (0, 1), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]
    for i in range(2, len(data), 2):
        style.append(("BACKGROUND", (0, i), (-1, i), ZEBRA))
    if total_row:
        style += [("BACKGROUND", (0, -1), (-1, -1), HEAD_BG), ("LINEABOVE", (0, -1), (-1, -1), 0.8, NAVY)]
    t.setStyle(TableStyle(style))
    return t


def _kpis(items, width):
    cells = [[P(label, "kpi_label") for label, _ in items], [P(value, "kpi_value") for _, value in items]]
    t = Table(cells, colWidths=[width / len(items)] * len(items))
    t.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.6, LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0, colors.white),
        ("LINEAFTER", (0, 0), (-2, -1), 0.6, LINE),
        ("BACKGROUND", (0, 0), (-1, -1), ZEBRA),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
    ]))
    return t


def _signatures(L, width):
    cells = [[P(f"{L['prepared']}: ____________________", "small"),
              P(f"{L['checked']}: ____________________", "small"),
              P(f"{L['approved_by']}: ____________________", "small")]]
    t = Table(cells, colWidths=[width / 3] * 3)
    t.setStyle(TableStyle([("TOPPADDING", (0, 0), (-1, -1), 18)]))
    return t


def _render(title, subtitle_parts, L, story_builder, orientation="landscape"):
    pagesize = landscape(A4) if orientation == "landscape" else A4
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=pagesize, leftMargin=14 * mm, rightMargin=14 * mm,
                            topMargin=26 * mm, bottomMargin=16 * mm, title=title, author=L["system"])
    width = pagesize[0] - doc.leftMargin - doc.rightMargin
    stamp = timezone.localtime().strftime("%d %b %Y %H:%M")

    def decorate(canvas, _doc):
        canvas.saveState()
        w, h = pagesize
        canvas.setFillColor(NAVY)
        canvas.rect(0, h - 6 * mm, w, 6 * mm, stroke=0, fill=1)
        text_x = 14 * mm
        if os.path.exists(LOGO_PATH):
            logo_h = 11 * mm
            logo_w = logo_h * LOGO_RATIO
            canvas.drawImage(LOGO_PATH, 14 * mm, h - 19 * mm, width=logo_w, height=logo_h, mask="auto")
            text_x += logo_w + 3 * mm
        eth = ETH_RE.search(L["system"])
        canvas.setFont(ETHIOPIC_BOLD if eth else LATIN_BOLD, 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(text_x, h - 14.5 * mm, L["system"])
        canvas.setFont(LATIN, 7.5)
        canvas.drawRightString(w - 14 * mm, h - 14.5 * mm, stamp)
        canvas.setStrokeColor(LINE)
        canvas.line(14 * mm, 11 * mm, w - 14 * mm, 11 * mm)
        # Draw the label and number in their own fonts (Ethiopic fonts lack Latin digits).
        number = f" {canvas.getPageNumber()}"
        label_font = ETHIOPIC if ETH_RE.search(L["page"]) else LATIN
        num_w = pdfmetrics.stringWidth(number, LATIN, 7.5)
        canvas.setFont(LATIN, 7.5)
        canvas.drawRightString(w - 14 * mm, 7 * mm, number)
        canvas.setFont(label_font, 7.5)
        canvas.drawRightString(w - 14 * mm - num_w, 7 * mm, L["page"])
        canvas.setFont(ETHIOPIC if ETH_RE.search(title) else LATIN, 7.5)
        canvas.drawString(14 * mm, 7 * mm, title)
        canvas.restoreState()

    story = [P(title, "title"), Spacer(1, 2), P("  ·  ".join(p for p in subtitle_parts if p), "subtitle"), Spacer(1, 10)]
    story += story_builder(width)
    doc.build(story, onFirstPage=decorate, onLaterPages=decorate)
    return buf.getvalue()


def _scope_text(L, fiscal_year, agency_obj=None, rfw_obj=None):
    return [f"{L['fy']}: {fiscal_year.name}",
            f"{L['agency']}: {agency_obj.code if agency_obj else L['all']}",
            f"{L['rfw']}: {rfw_obj.code if rfw_obj else L['all']}"]


# --------------------------------------------------------------------------- reports

def execution_report(fiscal_year, agency=None, rfw=None, lang="en", agency_obj=None, rfw_obj=None):
    L = labels(lang)
    s = build_summary(fiscal_year, agency, rfw)
    t = s["totals"]

    def build(width):
        out = [_kpis([
            (L["budget"], f"ETB {money(t['budget'])}"),
            (L["spent"], f"ETB {money(t['spent'])}"),
            (L["remaining"], f"ETB {money(t['remaining'])}"),
            (L["execution"], f"{t['utilization']:.1f}%"),
        ], width), Spacer(1, 14)]

        def section(title, header, rows, widths, nums, total=None):
            body = _table(header, rows, widths, nums, total) if rows else P(L["none"], "small")
            block = [P(title, "h2"), Spacer(1, 4), body]
            if len(rows) < 15:
                out.append(KeepTogether(block))  # keep short tables with their heading
            else:
                out.extend(block)
            out.append(Spacer(1, 12))

        name_of = (lambda r: r["name_am"] or r["name"]) if lang == "am" else (lambda r: r["name"])
        w = width
        section(L["by_source"], [L["source"], L["budget"], L["spent"], L["remaining"], L["execution"]],
                [[name_of(r), money(r["budget"]), money(r["spent"]), money(r["remaining"]), f"{r['utilization']:.1f}%"] for r in s["by_source"]],
                [w * .28, w * .19, w * .19, w * .19, w * .15], (1, 2, 3, 4),
                [L["total"], money(t["budget"]), money(t["spent"]), money(t["remaining"]), f"{t['utilization']:.1f}%"])
        section(L["by_agency"], [L["agency"], L["budget"], L["spent"], L["remaining"], L["execution"]],
                [[r["code"], money(r["budget"]), money(r["spent"]), money(r["remaining"]), f"{r['utilization']:.1f}%"] for r in s["by_agency"]],
                [w * .28, w * .19, w * .19, w * .19, w * .15], (1, 2, 3, 4))
        section(L["by_category"], [L["category"], L["allocated"], L["spent"], L["remaining"], L["execution"]],
                [[r["category"], money(r["allocated"]), money(r["spent"]), money(r["remaining"]), f"{r['utilization']:.1f}%"] for r in s["by_category"]],
                [w * .28, w * .19, w * .19, w * .19, w * .15], (1, 2, 3, 4))
        codes = s["by_code"]
        tot = lambda k: sum((Decimal(r[k]) for r in codes), ZERO)  # noqa: E731
        section(L["by_code"], [L["code"], L["description"], L["allocated"], L["spent"], L["remaining"], L["execution"]],
                [[r["code"], r["description"], money(r["allocated"]), money(r["spent"]), money(r["remaining"]), f"{r['utilization']:.1f}%"] for r in codes],
                [w * .08, w * .36, w * .15, w * .15, w * .15, w * .11], (2, 3, 4, 5),
                ["", L["total"], money(tot("allocated")), money(tot("spent")), money(tot("remaining")), f"{pct(tot('spent'), tot('allocated')):.1f}%"] if codes else None)
        out.append(_signatures(L, width))
        return out

    return _render(L["exec_title"], _scope_text(L, fiscal_year, agency_obj, rfw_obj), L, build)


def ledger_report(expenses, fiscal_year, filters_text, lang="en"):
    L = labels(lang)
    expenses = list(expenses)
    total = sum((e.amount for e in expenses), ZERO)

    def build(width):
        w = width
        rows = [[e.txn_no, e.date.strftime("%d/%m/%Y"), f"{e.budget_line.agency.code} · {e.budget_line.rfw.code}",
                 f"{e.budget_code.code} {e.budget_code.description}",
                 (e.funding_source.name_am or e.funding_source.name) if lang == "am" else e.funding_source.name,
                 e.description or "—", money(e.amount)] for e in expenses]
        return [
            _kpis([(L["count"], str(len(expenses))), (L["total"], f"ETB {money(total)}")], width),
            Spacer(1, 12),
            _table([L["txn"], L["date"], f"{L['agency']} · {L['rfw']}", L["code"], L["source"], L["description"],
                    L["amount"]], rows,
                   [w * .09, w * .08, w * .12, w * .22, w * .11, w * .27, w * .11], (6,),
                   ["", "", "", "", "", L["total"], money(total)]) if rows else P(L["none"], "small"),
            _signatures(L, width),
        ]

    return _render(L["ledger_title"], [f"{L['fy']}: {fiscal_year.name}" if fiscal_year else "", filters_text], L, build)


def line_statement(line, lang="en"):
    L = labels(lang)
    matrix_row = next(r for r in build_matrix(line.fiscal_year)["rows"] if r["id"] == line.id)
    expenses = Expense.objects.filter(budget_line=line).select_related(
        "budget_code", "funding_source").order_by("date", "id")

    def build(width):
        w = width
        fundings = list(line.fundings.select_related("funding_source"))
        allocs = matrix_row["allocations"]
        code_desc = {a.budget_code.code: a.budget_code.description for a in line.allocations.select_related("budget_code")}
        alloc_rows = []
        for code in sorted(allocs):
            a = allocs[code]
            alloc_rows.append([code, code_desc.get(code, ""), money(a["allocated"]), money(a["spent"]),
                               money(a["remaining"]),
                               f"{pct(a['spent'], a['allocated']):.1f}%"])
        out = [
            _kpis([(L["budget"], f"ETB {money(matrix_row['total'])}"), (L["allocated"], f"ETB {money(matrix_row['allocated'])}"),
                   (L["spent"], f"ETB {money(matrix_row['spent'])}"),
                   (L["remaining"], f"ETB {money(matrix_row['total'] - matrix_row['spent'])}"),
                   (L["execution"], f"{matrix_row['utilization']:.1f}%")], width),
            Spacer(1, 12), P(L["funding"], "h2"), Spacer(1, 4),
            _table([L["source"], L["amount"]],
                   [[(f.funding_source.name_am or f.funding_source.name) if lang == "am" else f.funding_source.name, money(f.amount)] for f in fundings],
                   [w * .5, w * .2], (1,), [L["total"], money(matrix_row["total"])]),
            Spacer(1, 12), P(L["allocations"], "h2"), Spacer(1, 4),
            _table([L["code"], L["description"], L["allocated"], L["spent"], L["remaining"], L["execution"]],
                   alloc_rows, [w * .08, w * .37, w * .15, w * .15, w * .14, w * .11], (2, 3, 4, 5)) if alloc_rows else P(L["none"], "small"),
            Spacer(1, 12), P(L["expenses"], "h2"), Spacer(1, 4),
        ]
        exp_rows = [[e.txn_no, e.date.strftime("%d/%m/%Y"), e.budget_code.code, e.description or "—",
                     money(e.amount)] for e in expenses]
        out.append(_table([L["txn"], L["date"], L["code"], L["description"], L["amount"]], exp_rows,
                          [w * .13, w * .11, w * .09, w * .52, w * .15], (4,),
                          ["", "", "", L["total"], money(sum((e.amount for e in expenses), ZERO))]) if exp_rows else P(L["none"], "small"))
        out += [Spacer(1, 12), _signatures(L, width)]
        return out

    agency_name = (line.agency.name_am or line.agency.name) if lang == "am" else line.agency.name
    return _render(L["line_title"], [f"{L['fy']}: {line.fiscal_year.name}", f"{L['agency']}: {line.agency.code} — {agency_name}",
                                     f"{L['rfw']}: {line.rfw.code} {line.rfw.title}"], L, build)


def filename(prefix):
    return f"{prefix}_{datetime.now().strftime('%Y%m%d_%H%M')}.pdf"
