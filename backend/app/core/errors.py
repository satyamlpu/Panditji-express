"""Standard error envelope and the exception handlers that produce it.

Every error response has the same shape:

    { "error": { "code": "...", "message": "...", "details": [...] } }
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings
from app.core.context import get_request_id

logger = logging.getLogger("panditji")


class APIError(Exception):
    """Raised by the app to return a controlled error with the standard shape."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "error",
        status_code: int = status.HTTP_400_BAD_REQUEST,
        details: list | None = None,
    ) -> None:
        self.message = message
        self.code = code
        self.status_code = status_code
        self.details = details or []
        super().__init__(message)


class NotFoundError(APIError):
    def __init__(self, message: str = "Resource not found") -> None:
        super().__init__(message, code="not_found", status_code=status.HTTP_404_NOT_FOUND)


class ForbiddenError(APIError):
    def __init__(self, message: str = "Not authorized") -> None:
        super().__init__(message, code="forbidden", status_code=status.HTTP_403_FORBIDDEN)


class UnauthorizedError(APIError):
    def __init__(self, message: str = "Not authenticated") -> None:
        super().__init__(
            message, code="unauthorized", status_code=status.HTTP_401_UNAUTHORIZED
        )


class ConflictError(APIError):
    def __init__(self, message: str = "Conflict") -> None:
        super().__init__(message, code="conflict", status_code=status.HTTP_409_CONFLICT)


def _resolve_request_id(request: Request | None) -> str | None:
    """The correlation id for this request.

    Prefers the live context var, then the copy the middleware stashed on
    ``request.state`` (needed for the framework's outermost 500 handler, which
    runs after the context var is reset).
    """
    rid = get_request_id()
    if rid:
        return rid
    if request is not None:
        return getattr(request.state, "request_id", None)
    return None


def _envelope(code: str, message: str, details: list, request_id: str | None) -> dict:
    """Standard error body.

    ``request_id`` is added (additively — existing fields are unchanged) so a
    client can quote it when reporting a failure and support can find the
    matching server logs. It is ``null`` outside a request context.
    """
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details,
            "request_id": request_id,
        }
    }


def _error_response(
    request: Request | None,
    *,
    status_code: int,
    code: str,
    message: str,
    details: list | None = None,
    headers: dict | None = None,
) -> JSONResponse:
    request_id = _resolve_request_id(request)
    response = JSONResponse(
        status_code=status_code,
        content=_envelope(code, message, details or [], request_id),
        headers=headers,
    )
    # Echo the correlation id on error responses too, so a client sees the same
    # id whether the request succeeded or failed.
    if request_id:
        response.headers.setdefault("X-Request-ID", request_id)
    return response


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(APIError)
    async def _handle_api_error(request: Request, exc: APIError) -> JSONResponse:
        return _error_response(
            request,
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            details=exc.details,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _handle_http_error(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = {
            401: "unauthorized",
            403: "forbidden",
            404: "not_found",
            409: "conflict",
            429: "rate_limited",
        }.get(exc.status_code, "error")
        return _error_response(
            request,
            status_code=exc.status_code,
            code=code,
            message=str(exc.detail),
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def _handle_validation(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = [
            {"field": ".".join(str(p) for p in e["loc"]), "message": e["msg"]}
            for e in exc.errors()
        ]
        return _error_response(
            request,
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            code="validation_error",
            message="Validation failed",
            details=details,
        )

    @app.exception_handler(Exception)
    async def _handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        # Never leak stack traces, SQL or paths to clients in production.
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        message = str(exc) if settings.debug else "Internal server error"
        return _error_response(
            request,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            code="internal_error",
            message=message,
        )
