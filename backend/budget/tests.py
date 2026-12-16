from datetime import date
from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.core.management import call_command
from rest_framework.test import APITestCase

import io

from openpyxl import Workbook, load_workbook

from .test_fixtures import load_test_data
from .models import Agency, BudgetAllocation, BudgetCode, BudgetLine, Expense, FundingSource, ResultsFramework


class BudgetRulesTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        load_test_data()

    def setUp(self):
        self.officer = User.objects.get(username="officer")
        self.manager = User.objects.get(username="manager")
        self.viewer = User.objects.get(username="viewer")
        self.line = BudgetLine.objects.get(agency__code="CNCDRD", rfw__code="1.1.26")
        self.code = BudgetCode.objects.get(code="6212")  # allocated 75,000; 28,500 spent
        self.partner = FundingSource.objects.get(code="PARTNER")

    def expense(self, **overrides):
        data = {"budget_line": self.line.pk, "budget_code": self.code.pk,
                "funding_source": self.partner.pk, "date": "2026-10-20", "amount": "1000.00"}
        data.update(overrides)
        return data

    def test_bulk_delete_skips_lines_with_expenses(self):
        rfw = ResultsFramework.objects.create(code="9.9.99", title="Empty test line")
        empty = BudgetLine.objects.create(fiscal_year=self.line.fiscal_year, agency=self.line.agency, rfw=rfw)
        ids = [self.line.pk, empty.pk]
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.post("/api/budget-lines/bulk-delete/", {"ids": ids}, format="json").status_code, 403)
        self.client.force_authenticate(self.manager)
        r = self.client.post("/api/budget-lines/bulk-delete/", {"ids": ids}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["deleted"], 1)
        self.assertEqual([s["id"] for s in r.data["skipped"]], [self.line.pk])
        self.assertTrue(BudgetLine.objects.filter(pk=self.line.pk).exists())
        self.assertFalse(BudgetLine.objects.filter(pk=empty.pk).exists())
        self.assertEqual(self.client.post("/api/budget-lines/bulk-delete/", {"ids": []}, format="json").status_code, 400)

    def test_officer_can_record_expense(self):
        self.client.force_authenticate(self.officer)
        r = self.client.post("/api/expenses/", self.expense(), format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data["txn_no"].startswith("TXN-"))

    def test_viewer_cannot_record_expense(self):
        self.client.force_authenticate(self.viewer)
        r = self.client.post("/api/expenses/", self.expense(), format="json")
        self.assertEqual(r.status_code, 403)

    def test_overspend_rejected(self):
        self.client.force_authenticate(self.officer)
        r = self.client.post("/api/expenses/", self.expense(amount="46500.01"), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("amount", r.data)
        r = self.client.post("/api/expenses/", self.expense(amount="46500.00"), format="json")
        self.assertEqual(r.status_code, 201, r.data)

    def test_code_without_allocation_rejected(self):
        self.client.force_authenticate(self.officer)
        other = BudgetCode.objects.get(code="6111")
        r = self.client.post("/api/expenses/", self.expense(budget_code=other.pk), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("budget_code", r.data)

    def test_source_without_funding_rejected(self):
        self.client.force_authenticate(self.officer)
        sdg = FundingSource.objects.get(code="SDG")
        r = self.client.post("/api/expenses/", self.expense(funding_source=sdg.pk), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("funding_source", r.data)

    def test_date_outside_fiscal_year_rejected(self):
        self.client.force_authenticate(self.officer)
        r = self.client.post("/api/expenses/", self.expense(date="2025-01-01"), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("date", r.data)

    def test_allocation_cannot_drop_below_spent(self):
        self.client.force_authenticate(self.manager)
        url = f"/api/budget-lines/{self.line.pk}/set-allocation/"
        r = self.client.post(url, {"budget_code": self.code.pk, "amount": "20000"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.post(url, {"budget_code": self.code.pk, "amount": "90000"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)

    def test_allocations_cannot_exceed_funding(self):
        self.client.force_authenticate(self.manager)
        url = f"/api/budget-lines/{self.line.pk}/set-allocation/"
        r = self.client.post(url, {"budget_code": self.code.pk, "amount": "99999999"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_officer_cannot_edit_budget(self):
        self.client.force_authenticate(self.officer)
        url = f"/api/budget-lines/{self.line.pk}/set-allocation/"
        r = self.client.post(url, {"budget_code": self.code.pk, "amount": "90000"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_line_with_expenses_cannot_be_deleted(self):
        self.client.force_authenticate(self.manager)
        r = self.client.delete(f"/api/budget-lines/{self.line.pk}/")
        self.assertEqual(r.status_code, 400)

    def test_reports(self):
        self.client.force_authenticate(self.viewer)
        r = self.client.get("/api/reports/summary/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["totals"]["spent"], sum(e.amount for e in Expense.objects.all()))
        self.assertNotIn("pending", r.data["totals"])
        r = self.client.get("/api/reports/matrix/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data["rows"]), 5)

    # ------------------------------------------------------------------ recording without approval

    def test_expense_counts_immediately(self):
        """No approval step: a saved expense is spent straight away and uses up the allocation."""
        self.client.force_authenticate(self.officer)
        r = self.client.post("/api/expenses/", self.expense(amount="46500.00"), format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertNotIn("status", r.data)
        r = self.client.get("/api/reports/matrix/")
        row = next(x for x in r.data["rows"] if x["id"] == self.line.pk)
        self.assertEqual(row["allocations"]["6212"]["spent"], Decimal("75000"))
        self.assertEqual(row["allocations"]["6212"]["remaining"], Decimal("0"))
        r = self.client.post("/api/expenses/", self.expense(amount="0.01"), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("amount", r.data)

    def test_officer_can_correct_and_delete_expense(self):
        self.client.force_authenticate(self.officer)
        pk = self.client.post("/api/expenses/", self.expense(amount="1000"), format="json").data["id"]
        # Editing re-checks the limit, excluding the expense's own old amount.
        r = self.client.put(f"/api/expenses/{pk}/", self.expense(amount="46500.00"), format="json")
        self.assertEqual(r.status_code, 200, r.data)
        r = self.client.put(f"/api/expenses/{pk}/", self.expense(amount="46500.01"), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.client.delete(f"/api/expenses/{pk}/").status_code, 204)

    def test_approval_endpoints_are_gone(self):
        self.client.force_authenticate(self.manager)
        pk = Expense.objects.first().pk
        self.assertEqual(self.client.post(f"/api/expenses/{pk}/approve/").status_code, 404)
        self.assertIn(self.client.post("/api/expenses/bulk-approve/", {"ids": [pk]}, format="json").status_code, (404, 405))
        self.assertEqual(self.client.get("/api/reports/pending/").status_code, 404)

    def test_excel_round_trip(self):
        self.client.force_authenticate(self.manager)
        r = self.client.get("/api/budget-lines/export-xlsx/")
        self.assertEqual(r.status_code, 200)
        wb = load_workbook(io.BytesIO(r.content))
        ws = wb["Budget"]
        header = [c.value for c in ws[1]]
        col = header.index("6212") + 1
        row = next(i for i in range(2, ws.max_row + 1)
                   if ws.cell(i, 1).value == "CNCDRD" and ws.cell(i, 2).value == "1.1.26")
        ws.cell(row, col, 80000)
        new_row = ws.max_row + 1
        ws.cell(new_row, 1, "NEWAG")
        ws.cell(new_row, 2, "9.9.99")
        ws.cell(new_row, 3, 1000)
        buf = io.BytesIO()
        wb.save(buf)

        def upload(**flags):
            f = io.BytesIO(buf.getvalue())
            f.name = "m.xlsx"
            return self.client.post("/api/budget-lines/import-xlsx/", {"file": f, **flags}, format="multipart")

        r = upload(dry_run="1")
        self.assertFalse(r.data["ok"])  # unknown agency without create_missing
        r = upload(dry_run="1", create_missing="1")
        self.assertTrue(r.data["ok"], r.data)
        self.assertFalse(r.data["committed"])
        self.assertEqual(r.data["summary"]["create"], 1)
        self.assertEqual(BudgetAllocation.objects.get(line=self.line, budget_code=self.code).amount, 75000)
        r = upload(create_missing="1")
        self.assertTrue(r.data["committed"], r.data)
        self.assertEqual(BudgetAllocation.objects.get(line=self.line, budget_code=self.code).amount, 80000)
        self.assertTrue(BudgetLine.objects.filter(agency__code="NEWAG").exists())

    def test_import_adds_new_department_and_leaves_existing_alone(self):
        self.client.force_authenticate(self.manager)
        existing_agency = Agency.objects.get(code="CNCDRD")
        existing_agency.name = "Original Full Name"
        existing_agency.save()

        wb = Workbook()
        ws = wb.active
        ws.title = "Budget"
        ws.append(["Department", "RFW", "GOVT", "Total", "6212"])
        ws.append(["CNCDRD", "1.1.26", 30000, 30000, 30000])
        ws.append(["BRAND_NEW_DEPT", "1.1.26", 2000, 2000, 2000])

        buf = io.BytesIO()
        wb.save(buf)

        buf.seek(0)
        buf.name = "import_test.xlsx"
        r = self.client.post("/api/budget-lines/import-xlsx/", {"file": buf, "create_missing": "0"}, format="multipart")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["ok"], r.data)
        self.assertTrue(r.data["committed"])

        new_agency = Agency.objects.filter(code="BRAND_NEW_DEPT").first()
        self.assertIsNotNone(new_agency)
        self.assertEqual(new_agency.code, "BRAND_NEW_DEPT")

        existing_agency.refresh_from_db()
        self.assertEqual(existing_agency.name, "Original Full Name")

    def test_import_requires_manager(self):
        self.client.force_authenticate(self.officer)
        r = self.client.post("/api/budget-lines/import-xlsx/", {}, format="multipart")
        self.assertEqual(r.status_code, 403)

    def test_pdf_reports(self):
        self.client.force_authenticate(self.viewer)
        for url in ["/api/reports/pdf/execution/?lang=am", "/api/reports/pdf/execution/",
                    f"/api/reports/pdf/line/{self.line.pk}/?lang=am",
                    "/api/expenses/export-pdf/?lang=am"]:
            r = self.client.get(url)
            self.assertEqual(r.status_code, 200, url)
            self.assertTrue(r.content.startswith(b"%PDF"), url)


    # ------------------------------------------------------------------ annual plan layout

    def _plan_workbook(self):
        """Mimic the AHRI annual plan: title row, headers in row 2, sub-headers rows 3-4,
        planning columns A–U, data from V, a grand-total row and messy numbers."""
        from openpyxl import Workbook
        from openpyxl.utils import column_index_from_string as ci

        wb = Workbook()
        ws = wb.active
        ws.title = "AHRI 2019 annual plan"
        ws["A1"] = "የ2019 በጀት ዓመት እቅድ"
        ws["A2"], ws["E2"], ws["Y2"], ws["Z2"] = "አላማ", "መለኪያና ዋና ዋና ተግባራት", "ፈጻሚ አካል", "RFW"
        ws["J3"], ws["W3"], ws["X3"], ws["V4"] = "ዒላማ", "ዒላማ", "የአመቱ አጠቃላይ ዒላማ", "ሰ"
        ws["Y5"] = "ignored-note"  # sub-header area noise must not break detection
        ws["Y5"] = None
        heads = {"AA": " የሚያስፈልግ በጀት", "AB": "ከመንግስት የተገኘ", "AC": "ከአጋር ድርጅት", "AD": "SDG", "AE": "ድምር",
                 "AF": "ክፍተት", "AG": "ምንጭ", "AH": "Source 1", "AI": "Source 2", "BE": 6212, "BF": "6213 ", "BN": 6231}
        for col, h in heads.items():
            ws[f"{col}2"] = h
        # Something in the ignored A–U range that looks like a header must not be used.
        ws["F2"] = "RFW"
        rows = [
            # row, agency, rfw, V, W, X, AA, AB, AC, AE, AF, AG, AH, AI, 6212, 6213, 6231
            (8, "KMD", "2.1.1", None, 0.25, 1, None, None, None, None, None, None, None, None, None, None, None),
            (10, "KMD", "2.1.3", None, None, 1, None, 1600000, None, None, None, None, None, None, None, None, 1002000),
            (13, "PIDD", "2.1.6", 2918, 0.5, 1, "2.800,000.00", 130000, None, 130000, None, None, None, None, None, None, 80000),
            (14, "PIDD", "2.1.7", None, None, 4, 180000, 20000, "4731000\n", 320000, 5000, "NORAD", 650000, 4081000, 500, 1000, None),
        ]
        for r, ag, rfw, v, w, x, aa, ab, ac, ae, af, src, s1, s2, c6212, c6213, c6231 in rows:
            ws.cell(r, 5, f"activity {r}")
            for col, val in zip(("Y", "Z", "V", "W", "X", "AA", "AB", "AC", "AE", "AF", "AG", "AH", "AI", "BE", "BF", "BN"),
                                (ag, rfw, v, w, x, aa, ab, ac, ae, af, src, s1, s2, c6212, c6213, c6231)):
                if val is not None:
                    ws.cell(r, ci(col), val)
        ws["B20"], ws["AB20"], ws["AE20"] = 99, 1750000, 450000  # grand total row (no agency)
        buf = io.BytesIO()
        wb.save(buf)
        return buf.getvalue()

    def _upload_plan(self, **flags):
        f = io.BytesIO(self._plan_workbook())
        f.name = "plan.xlsx"
        return self.client.post("/api/budget-lines/import-xlsx/",
                                {"file": f, "layout": "annual_plan", "create_missing": "1", **flags}, format="multipart")

    def test_annual_plan_import(self):
        self.client.force_authenticate(self.manager)
        r = self._upload_plan(dry_run="1")
        self.assertTrue(r.data["ok"], r.data)
        m = r.data["mapping"]
        self.assertEqual((m["header_row"], m["agency"], m["rfw"]), (2, "Y", "Z"))
        self.assertEqual(m["funding"], {"GOVT": "AB", "PARTNER": "AC", "SDG": "AD"})
        self.assertEqual(m["plan_fields"], {"target_sene": "V", "target_q4": "W", "target_annual": "X",
                                            "required_budget": "AA", "funding_gap": "AF", "partner_sources": "AG"})
        self.assertEqual(r.data["summary"]["rows"], 4)
        self.assertEqual(r.data["summary"]["by_source"]["GOVT"], Decimal("1750000.00"))
        self.assertEqual(r.data["summary"]["by_source"]["PARTNER"], Decimal("4731000.00"))
        self.assertEqual(r.data["summary"]["by_source"]["SDG"], Decimal("0.00"))
        self.assertEqual(r.data["summary"]["budget"], Decimal("6481000.00"))
        self.assertFalse(FundingSource.objects.filter(code="WB").exists())
        warned = [row for row in r.data["rows"] if row["warnings"]]
        self.assertEqual([w["rfw"] for w in warned], ["2.1.7"])  # total 320,000 vs 4,751,000

        r = self._upload_plan(skip_empty="1", dry_run="1")
        self.assertEqual(r.data["summary"]["skipped_empty"], 1)

        r = self._upload_plan()
        self.assertTrue(r.data["committed"], r.data)
        line = BudgetLine.objects.get(agency__code="PIDD", rfw__code="2.1.7")
        self.assertEqual(line.total_funding, 4751000)
        self.assertEqual(line.target_annual, 4)
        self.assertEqual(line.required_budget, 180000)
        self.assertEqual(line.funding_gap, 5000)
        self.assertEqual(line.partner_sources, "NORAD")
        self.assertEqual([p["amount"] for p in line.partner_breakdown], [650000, 4081000])
        self.assertEqual({a.budget_code.code: a.amount for a in line.allocations.all()}, {"6212": 500, "6213": 1000})
        other = BudgetLine.objects.get(agency__code="PIDD", rfw__code="2.1.6")
        self.assertEqual(other.required_budget, 2800000)  # "2.800,000.00"
        self.assertEqual(other.target_sene, 2918)
        self.assertTrue(BudgetLine.objects.filter(agency__code="KMD", rfw__code="2.1.1").exists())
        self.assertFalse(BudgetLine.objects.filter(rfw__code="").exists())

    def test_annual_plan_creates_unknown_budget_code_columns(self):
        """A code column (e.g. 6272) not set up yet is created with create_missing, else the import stops."""
        self.client.force_authenticate(self.manager)
        BudgetCode.objects.filter(code="6272").delete()
        wb = load_workbook(io.BytesIO(self._plan_workbook()))
        ws = wb.active
        ws["BO2"], ws["BO14"], ws["BE14"] = 6272, 300, 200  # keep allocations at 1,500
        buf = io.BytesIO()
        wb.save(buf)

        def upload(**flags):
            f = io.BytesIO(buf.getvalue())
            f.name = "plan.xlsx"
            return self.client.post("/api/budget-lines/import-xlsx/", {"file": f, "layout": "annual_plan", **flags},
                                    format="multipart")

        r = upload(create_missing="0", dry_run="1")
        self.assertFalse(r.data["ok"])
        self.assertIn("6272", r.data["error"])
        r = upload(create_missing="1", dry_run="1")
        self.assertTrue(r.data["ok"], r.data)
        self.assertEqual(r.data["mapping"]["new_codes"], ["6272"])
        self.assertFalse(BudgetCode.objects.filter(code="6272").exists())  # dry run rolls back
        r = upload(create_missing="1")
        self.assertTrue(r.data["committed"], r.data)
        code = BudgetCode.objects.get(code="6272")
        self.assertEqual(code.category, "Training")
        line = BudgetLine.objects.get(agency__code="PIDD", rfw__code="2.1.7")
        self.assertEqual(line.allocations.get(budget_code=code).amount, 300)

    def test_number_parser(self):
        from .excel import _number
        cases = {"4731000\n": 4731000, "2.800,000.00": 2800000, "3.280000.00": 3280000, "1,200,000": 1200000,
                 "1.600,000.00": 1600000, "ETB 5,000.50": 5000.5, 1002000: 1002000, 0.25: 0.25, "-": None, None: None}
        for raw, expected in cases.items():
            got = _number(raw)
            self.assertEqual(None if got is None else float(got), expected, raw)
        with self.assertRaises(ValueError):
            _number("abc")


class BootstrapTests(APITestCase):
    """A fresh install creates only role groups and the administrator — no budget data."""

    def test_bootstrap_creates_no_budget_data(self):
        import os
        from unittest import mock
        with mock.patch.dict(os.environ, {"DJANGO_SUPERUSER_USERNAME": "boss", "DJANGO_SUPERUSER_PASSWORD": "Str0ng-pass-91"}):
            call_command("bootstrap", stdout=open("/dev/null", "w"))
            call_command("bootstrap", stdout=open("/dev/null", "w"))  # safe to repeat
        self.assertEqual(list(User.objects.values_list("username", flat=True)), ["boss"])
        self.assertTrue(User.objects.get(username="boss").is_superuser)
        self.assertEqual(Group.objects.count(), 3)
        for model in (BudgetCode, FundingSource, BudgetLine, Expense):
            self.assertFalse(model.objects.exists(), model.__name__)

    def test_bootstrap_without_credentials_creates_nobody(self):
        import os
        from unittest import mock
        with mock.patch.dict(os.environ, {"DJANGO_SUPERUSER_USERNAME": "", "DJANGO_SUPERUSER_PASSWORD": ""}):
            call_command("bootstrap", stdout=open("/dev/null", "w"))
        self.assertFalse(User.objects.exists())


class AdminRoleTests(APITestCase):
    """The administrator manages users only and has no access to budget data."""

    @classmethod
    def setUpTestData(cls):
        load_test_data()

    def setUp(self):
        self.admin = User.objects.get(username="admin")
        self.manager = User.objects.get(username="manager")

    def test_admin_has_no_budget_access(self):
        self.client.force_authenticate(self.admin)
        for url in ["/api/fiscal-years/", "/api/budget-lines/", "/api/expenses/",
                    "/api/reports/summary/", "/api/reports/pdf/execution/"]:
            self.assertEqual(self.client.get(url).status_code, 403, url)

    def test_admin_can_manage_departments(self):
        self.client.force_authenticate(self.admin)
        r = self.client.get("/api/agencies/")
        self.assertEqual(r.status_code, 200)

        # Create department
        r = self.client.post("/api/agencies/", {"code": "ADMIN_DEPT", "name": "Admin Department", "name_am": "አድሚን"}, format="json")
        self.assertEqual(r.status_code, 201)
        dept_id = r.data["id"]

        # Update department
        r = self.client.patch(f"/api/agencies/{dept_id}/", {"name": "Updated Admin Department"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["name"], "Updated Admin Department")

        # Delete department
        r = self.client.delete(f"/api/agencies/{dept_id}/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(Agency.objects.filter(code="ADMIN_DEPT").exists())

    def test_officer_cannot_modify_departments(self):
        officer = User.objects.get(username="officer")
        self.client.force_authenticate(officer)
        # Safe method is allowed
        self.assertEqual(self.client.get("/api/agencies/").status_code, 200)
        # Write method is forbidden
        self.assertEqual(self.client.post("/api/agencies/", {"code": "OFF_DEPT", "name": "Officer Dept"}).status_code, 403)

    def test_admin_can_still_load_profile(self):
        self.client.force_authenticate(self.admin)
        r = self.client.get("/api/auth/me/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["role"], "admin")

    def test_admin_creates_user_and_resets_password(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post("/api/users/", {"username": "newofficer", "first_name": "New", "last_name": "Officer",
                                             "role": "finance_officer", "password": "Str0ng-pass-91"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["role"], "finance_officer")
        self.assertNotIn("password", r.data)
        user = User.objects.get(username="newofficer")
        self.assertTrue(user.check_password("Str0ng-pass-91"))
        self.assertFalse(user.is_superuser)

        r = self.client.post(f"/api/users/{user.pk}/reset-password/", {"password": "short"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.post(f"/api/users/{user.pk}/reset-password/", {"password": "An0ther-pass-77"}, format="json")
        self.assertEqual(r.status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.check_password("An0ther-pass-77"))

        r = self.client.patch(f"/api/users/{user.pk}/", {"role": "budget_manager", "is_active": False}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        user.refresh_from_db()
        self.assertFalse(user.is_active)
        self.assertEqual(list(user.groups.values_list("name", flat=True)), ["budget_manager"])

    def test_admin_cannot_demote_or_deactivate_self(self):
        self.client.force_authenticate(self.admin)
        r = self.client.patch(f"/api/users/{self.admin.pk}/", {"role": "viewer"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f"/api/users/{self.admin.pk}/", {"is_active": False}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_budget_users_cannot_manage_users(self):
        self.client.force_authenticate(self.manager)
        self.assertEqual(self.client.get("/api/users/").status_code, 403)


class TransfersRemovedTests(APITestCase):
    def test_transfer_endpoint_is_gone(self):
        load_test_data()
        self.client.force_authenticate(User.objects.get(username="admin"))
        self.assertEqual(self.client.get("/api/transfers/").status_code, 404)
