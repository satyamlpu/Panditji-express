"""Shared page/limit/offset handling for list endpoints.

Routers declare their page params with :func:`page_params` (which keeps each
endpoint's own default/limit) and hand the resulting :class:`PageParams` to a
repository's ``paginate``. This removes the ``offset((page-1)*size).limit(size)``
+ ``count()`` boilerplate that was copy-pasted across list routes, while leaving
the external query parameters (``page``, ``page_size``) and the :class:`Page`
response shape exactly as they were.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Query


@dataclass(frozen=True)
class PageParams:
    """A validated 1-based page request."""

    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size

    @property
    def limit(self) -> int:
        return self.page_size


def page_params(*, default_size: int = 20, max_size: int = 100):
    """A FastAPI dependency yielding :class:`PageParams`.

    ``default_size``/``max_size`` are per-endpoint so existing defaults (20, 24,
    50 …) and caps are preserved exactly.
    """

    def _dep(
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=default_size, ge=1, le=max_size),
    ) -> PageParams:
        return PageParams(page=page, page_size=page_size)

    return _dep
