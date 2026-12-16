"""Prepare a fresh installation: create the role groups and the first administrator account.

No budget data is created — fiscal years, departments, RFW codes, budget codes, funding sources,
budget lines and expenses are all entered by users (Master data, Budget lines, Excel import).

The administrator's credentials come only from the environment:
    DJANGO_SUPERUSER_USERNAME, DJANGO_SUPERUSER_PASSWORD, DJANGO_SUPERUSER_EMAIL (optional)
Safe to run on every start: existing users are never changed.
"""

import os

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand
from django.db import transaction

from budget.permissions import ROLE_GROUPS


class Command(BaseCommand):
    help = "Create role groups and the first administrator (from environment variables). Creates no budget data."

    @transaction.atomic
    def handle(self, *args, **options):
        for name in ROLE_GROUPS:
            Group.objects.get_or_create(name=name)

        User = get_user_model()
        if User.objects.filter(is_superuser=True).exists():
            return

        username = os.environ.get("DJANGO_SUPERUSER_USERNAME", "").strip()
        password = os.environ.get("DJANGO_SUPERUSER_PASSWORD", "")
        if not username or not password:
            self.stdout.write(self.style.WARNING(
                "No administrator exists yet. Set DJANGO_SUPERUSER_USERNAME and DJANGO_SUPERUSER_PASSWORD "
                "and restart, or run: python manage.py createsuperuser"))
            return
        User.objects.create_superuser(username, os.environ.get("DJANGO_SUPERUSER_EMAIL", ""), password)
        self.stdout.write(self.style.SUCCESS(f"Created administrator '{username}'."))
