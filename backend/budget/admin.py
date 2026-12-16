from django.contrib import admin

from .models import Agency


@admin.register(Agency)
class AgencyAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "name_am", "is_active", "created_at")
    list_filter = ("is_active",)
    search_fields = ("code", "name", "name_am")
    ordering = ("code",)
