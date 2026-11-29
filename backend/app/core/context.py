"""Per-request correlation id, carried on a context variable.

A correlation (request) id is generated — or taken from an inbound
``X-Request-ID`` header — by :class:`app.core.middleware.RequestContextMiddleware`
and stored here for the lifetime of the request. Logging and the error envelope
read it back so every log line and error response can be traced to one request,
across the async call stack, without threading an argument through every layer.
"""

from __future__ import annotations

import uuid
from contextvars import ContextVar, Token

_request_id: ContextVar[str | None] = ContextVar("request_id", default=None)


def new_request_id() -> str:
    """A fresh, URL-safe correlation id."""
    return uuid.uuid4().hex


def set_request_id(request_id: str) -> Token:
    """Bind ``request_id`` to the current context; returns a reset token."""
    return _request_id.set(request_id)


def reset_request_id(token: Token) -> None:
    """Restore the previous correlation id (pair with :func:`set_request_id`)."""
    _request_id.reset(token)


def get_request_id() -> str | None:
    """The current request's correlation id, or ``None`` outside a request."""
    return _request_id.get()
