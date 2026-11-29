"""Structured application logging.

``configure_logging()`` is called once at startup. Every log record is stamped
with the current request's correlation id (see :mod:`app.core.context`), so logs
can be grouped per request. Output is human-readable key=value text in
development and single-line JSON in production (``LOG_JSON=true``), which ships
cleanly into log aggregators without a parsing step.

No third-party dependency: the JSON formatter is a tiny stdlib ``json`` wrapper.
"""

from __future__ import annotations

import json
import logging

from app.core.config import settings
from app.core.context import get_request_id

# Attributes present on every ``LogRecord``; anything else a caller attaches via
# ``logger.info(..., extra={...})`` is treated as structured context and emitted.
_RESERVED = set(
    logging.makeLogRecord({}).__dict__.keys()
) | {"message", "asctime", "request_id", "taskName"}


class RequestIdFilter(logging.Filter):
    """Inject the current correlation id onto each record as ``request_id``."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = get_request_id() or "-"
        return True


class KeyValueFormatter(logging.Formatter):
    """``2026-01-01 … LEVEL logger [req=…] message key=value`` for humans."""

    default_time_format = "%Y-%m-%d %H:%M:%S"

    def format(self, record: logging.LogRecord) -> str:
        base = (
            f"{self.formatTime(record)} {record.levelname:<7} {record.name} "
            f"[req={getattr(record, 'request_id', '-')}] {record.getMessage()}"
        )
        extras = _extra_fields(record)
        if extras:
            base += " " + " ".join(f"{k}={v}" for k, v in extras.items())
        if record.exc_info:
            base += "\n" + self.formatException(record.exc_info)
        return base


class JsonFormatter(logging.Formatter):
    """One JSON object per line; safe for log shippers."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", "-"),
            "message": record.getMessage(),
        }
        payload.update(_extra_fields(record))
        if record.exc_info:
            payload["exc_info"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


def _extra_fields(record: logging.LogRecord) -> dict:
    return {
        k: v
        for k, v in record.__dict__.items()
        if k not in _RESERVED and not k.startswith("_")
    }


def configure_logging() -> None:
    """Install the correlation-id filter and formatter on the root logger.

    Idempotent: safe to call more than once (e.g. under test reloads)."""
    level = getattr(logging, settings.log_level.upper(), logging.INFO)
    handler = logging.StreamHandler()
    handler.addFilter(RequestIdFilter())
    handler.setFormatter(JsonFormatter() if settings.log_json else KeyValueFormatter())

    root = logging.getLogger()
    root.setLevel(level)
    # Replace any handlers we previously installed so re-configuration is clean
    # and we never double-log.
    for existing in list(root.handlers):
        root.removeHandler(existing)
    root.addHandler(handler)

    # Uvicorn installs its own access/error handlers that would bypass our
    # formatter; let them propagate to the root handler instead.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        lg = logging.getLogger(name)
        lg.handlers.clear()
        lg.propagate = True
