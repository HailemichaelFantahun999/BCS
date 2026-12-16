from rest_framework.permissions import SAFE_METHODS, BasePermission

ADMIN = "admin"
MANAGER = "budget_manager"
OFFICER = "finance_officer"
VIEWER = "viewer"

ROLE_GROUPS = [MANAGER, OFFICER, VIEWER]
ROLES = [ADMIN, *ROLE_GROUPS]
ROLE_LABELS = {
    ADMIN: "Administrator",
    MANAGER: "Budget Manager",
    OFFICER: "Finance Officer",
    VIEWER: "Viewer",
}


def user_role(user):
    if not user or not user.is_authenticated:
        return None
    if user.is_superuser:
        return ADMIN
    names = set(user.groups.values_list("name", flat=True))
    for role in ROLE_GROUPS:
        if role in names:
            return role
    return VIEWER


# The administrator is a system role only (users, passwords, system settings):
# it has no access to budget data or budget actions.

def can_manage(user):
    return user_role(user) == MANAGER


def can_record(user):
    return user_role(user) in (MANAGER, OFFICER)


def is_budget_user(user):
    return user_role(user) in ROLE_GROUPS


class IsBudgetUser(BasePermission):
    """Any signed-in budget role (manager, officer, viewer). Administrators are excluded."""

    message = "Administrators manage users and system settings only; they have no access to budget data."

    def has_permission(self, request, view):
        return is_budget_user(request.user)


class IsSystemAdmin(BasePermission):
    message = "Only administrators can manage users."

    def has_permission(self, request, view):
        return user_role(request.user) == ADMIN


class IsAdminOrManagerOrReadOnly(BasePermission):
    """Read for all authenticated budget users and administrators; write for administrators and budget managers."""

    message = "Only administrators and budget managers can manage departments."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        role = user_role(request.user)
        if request.method in SAFE_METHODS:
            return role in ROLES
        return role in (ADMIN, MANAGER)


class IsManagerOrReadOnly(IsBudgetUser):
    """Read for budget users; write for budget managers."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method in SAFE_METHODS or can_manage(request.user)


class IsOfficerOrReadOnly(IsBudgetUser):
    """Read for budget users; write for finance officers and budget managers."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method in SAFE_METHODS or can_record(request.user)
