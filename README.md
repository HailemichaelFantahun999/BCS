# Budget Control System (BCS) — Armauer Hansen Research Institute

Budget planning and expenditure control. Budgets are set per **department (ፈፃሚ አካል)** × **RFW code**,
funded by one or more **funding sources** and allocated to **budget codes**. Finance officers record
expenses; the system blocks any payment that would go over what is left.

Stack: **React 19 + Vite + Tailwind 4** · **Django 5.2 + DRF + JWT** · **PostgreSQL 16** · **Docker Compose**

The system ships with **no built-in data**. Everything — fiscal years, departments, RFW codes, budget codes,
funding sources, budget lines, users — is entered through the app (or imported from Excel).

## First start

```bash
cp .env.example .env        # set DJANGO_SUPERUSER_USERNAME / DJANGO_SUPERUSER_PASSWORD (and other secrets)
docker compose up --build
```

| What        | URL                              |
|-------------|----------------------------------|
| Web app     | http://localhost:5173            |
| API         | http://localhost:8000/api/       |
| Django admin| http://localhost:8000/admin/     |

On first start the administrator from `.env` is created (an existing administrator is never changed).
Then:

1. Sign in as the administrator → **Users & access** → create Budget Managers, Finance Officers and Viewers.
2. Sign in as a Budget Manager → **Master data**: add fiscal years, departments, RFW codes, budget codes and
   funding sources.
3. **Budget lines**: create lines (funding per source + code allocations), or **Import Excel**.
4. Finance Officers record expenses.

Code changes hot-reload in both containers. Reset everything with `docker compose down -v`.

Run backend tests (they use their own sample data, never the real database):

```bash
docker compose run --rm --entrypoint "" backend python manage.py test budget
```

## Production-style deployment

```bash
cp .env.example .env        # set real secrets
docker compose -f docker-compose.prod.yml up --build -d
# → http://localhost:8080  (nginx serves the React build and proxies /api, /admin, /static to gunicorn)
```

## Roles

| Role | Can do |
|---|---|
| Administrator | User accounts, roles, password resets, departments, system settings only — no access to budget lines or expenses |
| Budget Manager | Master data, budget lines, allocations, Excel import, expenses, reports |
| Finance Officer | Record, correct and delete expenses; reports |
| Viewer | Read-only |

## Features

| Area | What it does |
|---|---|
| Dashboard | Budget, expenditure, amount left, execution rate; monthly trend, sources, categories, departments, recent expenses |
| Budget matrix | Department × RFW × budget-code grid with execution bars; click a cell to edit an allocation or record an expense; Excel export |
| Budget lines | Create/edit lines (funding per source + code allocations), **Excel import** with validation preview, **PDF statement** per line |
| Record expense | Pick department → RFW → budget code → funding source; the amount left on each is shown live and amounts over the limit are refused |
| Expense ledger | Search, filters (code, source, dates), sorting, CSV & PDF export |
| Analytics | Charts and code utilisation table |
| Reports & exports | PDF: execution report, ledger report, line statement (English or Amharic); Excel matrix workbook & blank template |
| Master data | Fiscal years, departments, RFW codes, budget codes, funding sources |
| Users & access | Administrator creates users, assigns roles, resets passwords |
| Language | English / አማርኛ switch; Amharic mode shows Ethiopian-calendar dates |

## Importing the annual plan workbook

Budget lines → **Import Excel** → layout **Annual plan workbook**. The plan file is used as-is: the header
row is found automatically, columns A–U are ignored and columns **V → end** are read:

| Column | Meaning | Stored as |
|---|---|---|
| V, W, X | Sene / Q4 / annual target | line `target_sene`, `target_q4`, `target_annual` |
| Y, Z | ፈጻሚ አካል, RFW | department + RFW (one budget line per row) |
| AA | የሚያስፈልግ በጀት | `required_budget` |
| AB → AD | funding columns | matched to your funding sources by code, name or Amharic name |
| AE | ድምር | cross-check only (mismatch → warning) |
| AF, AG | ክፍተት, ምንጭ | `funding_gap`, `partner_sources` |
| AH–AU | Source 1–14 | `partner_breakdown` |
| AV → | budget-code columns | allocations, matched to your budget codes |

Rows without department/RFW (sub-headers, totals, analysis rows) are skipped. Numbers typed as text are parsed.
Tick *Create missing departments / RFW codes* on the first import. Funding sources and budget codes must
exist in Master data first.

## Excel import format (system template)

Sheet `Budget`, row 1 = headers, one budget line per row:

```
Department | RFW | <funding source codes…> | Total | <budget codes…>
```

Download the template from Budget lines to get the exact columns for your master data. The older header
`Agency` and the Amharic headers (ፈፃሚ አካል, ድምፅ, funding-source names) are understood too. Only columns
present are changed. Import runs as a dry run first; nothing is saved unless every row is valid.

## Domain model

```
FiscalYear ─┐
Department ─┼─< BudgetLine >─┬─< BudgetLineFunding >── FundingSource
RFW ────────┘                ├─< BudgetAllocation   >── BudgetCode
                             └─< Expense ──> BudgetCode, FundingSource
```

(In the code and API the department model is still called `Agency` / `agency`.)

* **BudgetLine** — one matrix row: department + RFW in a fiscal year (unique).
* **BudgetLineFunding** — amount per funding source; their sum is the line total.
* **BudgetAllocation** — amount per budget code.
* **Expense** — a payment with auto number `TXN-000001`, description, audit user.
  It counts as spent as soon as it is saved (there is no approval step).

## Business rules (enforced server-side)

1. Total allocations on a line ≤ total funding of the line.
2. An expense must use a budget code allocated on its line and a funding source that funds it.
3. An expense cannot exceed what is left on its code allocation **or** on its funding source
   (left = amount − recorded expenses). Switch off with `BUDGET_ALLOW_OVERSPEND=1`.
4. Allocations/funding can't be reduced below what is already spent.
5. Editing an expense re-checks the limits (its own old amount is given back first).
6. Expense date must be inside the fiscal year. Closed fiscal years are read-only.
7. Lines with expenses, and master data in use, can't be deleted (deactivate instead).
8. Postings lock the budget line row (`SELECT … FOR UPDATE`) so concurrent payments can't overspend.

## API overview

| Endpoint | Notes |
|---|---|
| `POST /api/auth/token/`, `/api/auth/token/refresh/`, `GET /api/auth/me/` | JWT auth |
| `/api/users/`, `POST /api/users/{id}/reset-password/` | Administrator only |
| `/api/fiscal-years/`, `/agencies/`, `/rfws/`, `/budget-codes/`, `/funding-sources/` | Master data CRUD |
| `/api/budget-lines/?fiscal_year=&agency=&rfw=` | Nested fundings + allocations, spent per code/source |
| `POST /api/budget-lines/{id}/set-allocation/` | Change a single code allocation |
| `/api/expenses/?fiscal_year=&agency=&rfw=&budget_code=&funding_source=&date_from=&date_to=&search=` | Paginated ledger |
| `GET /api/expenses/export/?…` | CSV (UTF-8 BOM, Excel-friendly) |
| `GET /api/reports/matrix/?fiscal_year=&agency=&rfw=` | Matrix view data (allocated, spent, remaining) |
| `GET /api/reports/summary/?fiscal_year=&agency=&rfw=` | KPIs, by source/category/department/code, monthly |
| `GET /api/budget-lines/export-xlsx/?fiscal_year=&template=1` | Excel matrix / blank template |
| `POST /api/budget-lines/import-xlsx/` (multipart: `file`, `fiscal_year`, `dry_run`, `create_missing`) | Excel import |
| `GET /api/reports/pdf/execution/?…&lang=am` | Budget execution PDF |
| `GET /api/reports/pdf/line/{id}/?lang=` | Budget line statement PDF |
| `GET /api/expenses/export-pdf/?…&lang=` | Expense ledger PDF |

## Project layout

```
backend/   Django project (config/) and the `budget` app (models, serializers, views, services, tests)
           budget/excel.py (import/export), budget/pdf.py (ReportLab reports, Noto fonts for Amharic)
           budget/management/commands/bootstrap.py (role groups + first administrator; no budget data)
           budget/test_fixtures.py (sample data used only by the tests)
frontend/  React app: src/pages (Dashboard, Matrix, BudgetLines, Ledger, Analytics, Reports, MasterData,
           Users, Login), src/components (Layout, AdminLayout, ExpenseDrawer, ui kit),
           src/context (auth + app scope), src/i18n (language provider + am.js Amharic dictionary)
```

To add a UI string: wrap it in `t('English text')` and add the Amharic line to `src/i18n/am.js`.
