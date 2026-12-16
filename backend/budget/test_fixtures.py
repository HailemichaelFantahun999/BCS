"""Sample data used ONLY by the automated tests (budget/tests.py).

It is never loaded into a real installation; the app itself ships with no budget data.
"""

from datetime import date
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group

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
from .permissions import MANAGER, OFFICER, ROLE_GROUPS, VIEWER

TEST_PASSWORD = "test-pass-1234"

BUDGET_CODES = [
    ("6111", "Personal Services", "Basic Salary - Permanent Employees"),
    ("6113", "Personal Services", "Basic Salary - Temporary Employees"),
    ("6114", "Personal Services", "Overtime Payments"),
    ("6116", "Personal Services", "Pensions Contribution"),
    ("6121", "Allowances", "Representation Allowance"),
    ("6123", "Allowances", "House Allowance"),
    ("6131", "Benefits", "Medical Expense Coverage"),
    ("6133", "Benefits", "Uniform & Attire Allowance"),
    ("6211", "Goods & Supplies", "Office Supplies & Stationery"),
    ("6212", "Goods & Supplies", "Printed Materials & Publications"),
    ("6213", "Goods & Supplies", "Educational & Training Materials"),
    ("6214", "Goods & Supplies", "Fuel & Lubricants"),
    ("6215", "Goods & Supplies", "Spare Parts & Maintenance Supplies"),
    ("6217", "Goods & Supplies", "Food & Refreshments"),
    ("6218", "Goods & Supplies", "Medical Supplies"),
    ("6219", "Goods & Supplies", "Uniforms & Clothing Supplies"),
    ("6222", "Services", "Telecommunication & Postage"),
    ("6223", "Services", "Electricity & Water Services"),
    ("6231", "Travel & Operations", "Per Diem & Field Allowances"),
    ("6232", "Travel & Operations", "Local Transport & Mileage"),
    ("6233", "Travel & Operations", "International Travel & Accommodation"),
    ("6241", "Maintenance Services", "Vehicle Maintenance & Repairs"),
    ("6243", "Maintenance Services", "Building & Facility Repairs"),
    ("6244", "Maintenance Services", "Office Equipment Maintenance"),
    ("6251", "Contracted Services", "Consultancy Services"),
    ("6253", "Contracted Services", "Janitorial & Security Services"),
    ("6254", "Contracted Services", "Audit Fees"),
    ("6255", "Contracted Services", "Legal & Professional Fees"),
    ("6256", "Contracted Services", "Advertising & Public Relations"),
    ("6257", "Contracted Services", "IT & Software Support Services"),
    ("6258", "Contracted Services", "Hospitality & Event Hosting"),
    ("6259", "Contracted Services", "Other Operational Services"),
    ("6271", "Training & Seminars", "Capacity Building & Workshops"),
    ("6313", "Fixed Assets", "Office Furniture & Fixtures"),
    ("6314", "Fixed Assets", "IT Equipment & Computers"),
    ("6315", "Fixed Assets", "Vehicles & Heavy Machinery"),
]

FUNDING_SOURCES = [
    ("GOVT", "Government", "ከመንግስት የተገኘ", 1),
    ("PARTNER", "Partner Organization", "ከአጋር ድርጅት", 2),
    ("SDG", "SDG Pool Fund", "SDG", 3),
]

AGENCIES = ["CNCDRD", "KMD", "LMD"]
RFWS = ["1.1.26", "2.1.27", "3.1.26", "4.2.10"]

BUDGET_LINES = [
    ("CNCDRD", "1.1.26", {"GOVT": 925000, "PARTNER": 12250000},
     {"6212": 75000, "6214": 250000, "6223": 400000, "6233": 200000}),
    ("KMD", "2.1.27", {"GOVT": 1125000, "PARTNER": 12250000, "SDG": 20000000},
     {"6123": 75000, "6131": 250000, "6217": 400000, "6233": 200000, "6251": 200000}),
    ("LMD", "3.1.26", {"GOVT": 1125000, "PARTNER": 12250000, "SDG": 10000000},
     {"6123": 75000, "6131": 250000, "6217": 400000, "6233": 200000, "6251": 200000}),
    ("CNCDRD", "4.2.10", {"GOVT": 2500000, "PARTNER": 8000000, "SDG": 5000000},
     {"6111": 1200000, "6211": 300000, "6241": 450000, "6271": 600000}),
    ("KMD", "1.1.26", {"GOVT": 1800000, "PARTNER": 5000000, "SDG": 3000000},
     {"6212": 120000, "6214": 180000, "6314": 500000}),
]

EXPENSES = [
    ("CNCDRD", "1.1.26", date(2026, 9, 15), "6212", "PARTNER", 28500, "Printing annual strategic report brochures"),
    ("CNCDRD", "1.1.26", date(2026, 9, 28), "6214", "PARTNER", 92000, "Monthly vehicle fleet fuel allocation"),
    ("KMD", "2.1.27", date(2026, 10, 4), "6217", "SDG", 145000, "Workshop refreshments & venue rental"),
    ("LMD", "3.1.26", date(2026, 10, 12), "6251", "SDG", 120000, "Technical advisory consultancy fees"),
    ("CNCDRD", "4.2.10", date(2026, 10, 22), "6211", "GOVT", 48500, "Office stationery for Q2"),
    ("KMD", "1.1.26", date(2026, 10, 27), "6314", "PARTNER", 236000, "Laptops for field monitoring team (4 units)"),
    ("LMD", "3.1.26", date(2026, 10, 30), "6233", "PARTNER", 64800, "Regional coordination meeting travel"),
]


def load_test_data():
    User = get_user_model()
    groups = {name: Group.objects.get_or_create(name=name)[0] for name in ROLE_GROUPS}
    User.objects.create_superuser("admin", "", TEST_PASSWORD)
    for username, role in [("manager", MANAGER), ("officer", OFFICER), ("viewer", VIEWER)]:
        user = User.objects.create_user(username, password=TEST_PASSWORD)
        user.groups.add(groups[role])

    FiscalYear.objects.create(name="FY A", start_date=date(2025, 7, 8), end_date=date(2026, 7, 7), is_closed=True)
    FiscalYear.objects.create(name="FY B", start_date=date(2026, 7, 8), end_date=date(2027, 7, 7), is_active=True)
    for code, category, desc in BUDGET_CODES:
        BudgetCode.objects.create(code=code, category=category, description=desc)
    for code, name, name_am, order in FUNDING_SOURCES:
        FundingSource.objects.create(code=code, name=name, name_am=name_am, sort_order=order)

    fy = FiscalYear.objects.filter(is_active=True).first() or FiscalYear.objects.first()
    for code in AGENCIES:
        Agency.objects.get_or_create(code=code, defaults={"name": code})
    for code in RFWS:
        ResultsFramework.objects.get_or_create(code=code)

    sources = {s.code: s for s in FundingSource.objects.all()}
    codes = {c.code: c for c in BudgetCode.objects.all()}
    lines = {}
    for agency, rfw, funding, allocations in BUDGET_LINES:
        line = BudgetLine.objects.create(
            fiscal_year=fy, agency=Agency.objects.get(code=agency),
            rfw=ResultsFramework.objects.get(code=rfw))
        for src, amount in funding.items():
            BudgetLineFunding.objects.create(line=line, funding_source=sources[src], amount=Decimal(amount))
        for code, amount in allocations.items():
            BudgetAllocation.objects.create(line=line, budget_code=codes[code], amount=Decimal(amount))
        lines[(agency, rfw)] = line

    officer = User.objects.filter(username="officer").first()
    for agency, rfw, d, code, src, amount, desc in EXPENSES:
        Expense.objects.create(
            budget_line=lines[(agency, rfw)], budget_code=codes[code], funding_source=sources[src],
            date=d, amount=Decimal(amount), description=desc,
            created_by=officer, updated_by=officer)
