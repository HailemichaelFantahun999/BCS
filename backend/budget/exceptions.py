from django.db.models import ProtectedError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


def exception_handler(exc, context):
    if isinstance(exc, ProtectedError):
        return Response(
            {"detail": "This record is in use by other records and cannot be deleted. "
                       "Deactivate it instead."},
            status=status.HTTP_409_CONFLICT,
        )
    return drf_exception_handler(exc, context)
