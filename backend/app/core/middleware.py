"""Security response headers applied to every backend response.

The frontend serves its own headers too (next.config.ts); these protect the
API responses and any content served directly from FastAPI (e.g. /docs).
"""

from __future__ import annotations

import logging
import time

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app.core.config import settings
from app.core.context import new_request_id, reset_request_id, set_request_id

_access_log = logging.getLogger("panditji.access")

# Inbound correlation ids are echoed, not trusted blindly: cap the length and
# keep it to safe header characters so a client can't inject log noise or a
# response-splitting payload via X-Request-ID.
REQUEST_ID_HEADER = "X-Request-ID"
_MAX_REQUEST_ID_LEN = 128


def _clean_request_id(raw: str | None) -> str:
    if not raw:
        return new_request_id()
    candidate = raw.strip()[:_MAX_REQUEST_ID_LEN]
    if candidate and all(c.isalnum() or c in "-_." for c in candidate):
        return candidate
    return new_request_id()


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assign a correlation id to every request and log its completion.

    The id comes from an inbound ``X-Request-ID`` (sanitised) or is generated,
    is bound to the context so logs and the error envelope can reference it, and
    is echoed back on the response header for client-side correlation.
    """

    async def dispatch(self, request: Request, call_next):
        request_id = _clean_request_id(request.headers.get(REQUEST_ID_HEADER))
        token = set_request_id(request_id)
        # Also stash on request state: the framework's outermost 500 handler runs
        # outside this middleware (after the contextvar is reset), so it reads the
        # id from here instead. See app/core/errors.py.
        request.state.request_id = request_id
        start = time.perf_counter()
        try:
            response = await call_next(request)
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            response.headers[REQUEST_ID_HEADER] = request_id
            _access_log.info(
                "request completed",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                    "duration_ms": elapsed_ms,
                },
            )
            return response
        except Exception:
            # The exception handlers build the client response; record the
            # failed request here with its correlation id, then re-raise.
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            _access_log.exception(
                "request failed",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "duration_ms": elapsed_ms,
                },
            )
            raise
        finally:
            reset_request_id(token)


_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    # The API returns JSON only; lock scripting/embedding down hard.
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
}


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        for key, value in _HEADERS.items():
            response.headers.setdefault(key, value)
        if settings.is_production:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=63072000; includeSubDomains"
            )
        return response
