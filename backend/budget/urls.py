from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("fiscal-years", views.FiscalYearViewSet)
router.register("agencies", views.AgencyViewSet)
router.register("rfws", views.ResultsFrameworkViewSet)
router.register("budget-codes", views.BudgetCodeViewSet)
router.register("funding-sources", views.FundingSourceViewSet)
router.register("budget-lines", views.BudgetLineViewSet, basename="budget-line")
router.register("expenses", views.ExpenseViewSet, basename="expense")
router.register("users", views.UserViewSet, basename="user")

urlpatterns = [
    path("reports/matrix/", views.MatrixReportView.as_view(), name="report-matrix"),
    path("reports/summary/", views.SummaryReportView.as_view(), name="report-summary"),
    path("reports/pdf/execution/", views.ExecutionPdfView.as_view(), name="pdf-execution"),
    path("reports/pdf/line/<int:pk>/", views.LineStatementPdfView.as_view(), name="pdf-line"),
    *router.urls,
]
