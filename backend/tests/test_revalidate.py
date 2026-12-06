"""Frontend on-demand revalidation webhook (`app.services.revalidate`).

Regression cover for the production bug where FRONTEND_REVALIDATE_URL pointed at
a host that 3xx-redirected to the canonical domain: the old client did not
follow redirects and treated the 3xx as success, so `revalidateTag` never ran
and published releases only appeared via the slow time-based ISR fallback.
"""

from __future__ import annotations

import httpx

from app.core import config
from app.services import revalidate


def _mock_client(monkeypatch, handler):
    transport = httpx.MockTransport(handler)
    real_client = httpx.AsyncClient

    def factory(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr(revalidate.httpx, "AsyncClient", factory)


async def test_revalidate_success(monkeypatch):
    monkeypatch.setattr(
        config.settings, "frontend_revalidate_url",
        "https://canonical.example/api/revalidate", raising=False,
    )
    monkeypatch.setattr(config.settings, "revalidate_secret", "s3cret", raising=False)
    seen: list[list[str]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        assert req.headers.get("x-revalidate-secret") == "s3cret"
        seen.append(req.url.path)
        return httpx.Response(200, json={"revalidated": True})

    _mock_client(monkeypatch, handler)
    r = await revalidate._post(["releases"])
    assert r.ok is True and seen  # actually delivered


async def test_revalidate_follows_redirect_to_canonical(monkeypatch):
    """A webhook URL that 307-redirects (e.g. *.vercel.app → custom domain, or
    www → apex) must still deliver the POST to the final route and succeed."""
    monkeypatch.setattr(
        config.settings, "frontend_revalidate_url",
        "https://alias.example/api/revalidate", raising=False,
    )
    monkeypatch.setattr(config.settings, "revalidate_secret", "s3cret", raising=False)
    delivered: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "alias.example":
            return httpx.Response(
                307, headers={"Location": "https://canonical.example/api/revalidate"}
            )
        # Followed POST reaches the canonical host with method + body AND the
        # custom secret header intact. httpx strips Authorization/Cookie across
        # a cross-host redirect but keeps custom headers — the real site checks
        # x-revalidate-secret, so if it were dropped the followed POST would 403.
        assert req.method == "POST"
        assert req.headers.get("x-revalidate-secret") == "s3cret"
        delivered.append(req.url.host)
        return httpx.Response(200, json={"revalidated": True})

    _mock_client(monkeypatch, handler)
    r = await revalidate._post(["releases"])
    assert r.ok is True
    assert delivered == ["canonical.example"]  # redirect was followed


async def test_revalidate_secret_mismatch_is_failure(monkeypatch):
    monkeypatch.setattr(
        config.settings, "frontend_revalidate_url",
        "https://canonical.example/api/revalidate", raising=False,
    )
    monkeypatch.setattr(config.settings, "revalidate_secret", "wrong", raising=False)

    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"error": "forbidden"})

    _mock_client(monkeypatch, handler)
    r = await revalidate._post(["releases"])
    assert r.ok is False and "403" in r.detail


async def test_revalidate_unresolved_redirect_is_failure(monkeypatch):
    """If a redirect cannot resolve to a 2xx, it must be reported as a failure
    — never a false 'ok' (the original silent-no-op bug)."""
    monkeypatch.setattr(
        config.settings, "frontend_revalidate_url",
        "https://loop.example/api/revalidate", raising=False,
    )
    monkeypatch.setattr(config.settings, "revalidate_secret", "s3cret", raising=False)

    def handler(req: httpx.Request) -> httpx.Response:
        # Redirects to itself → httpx raises TooManyRedirects → caught as failure.
        return httpx.Response(
            307, headers={"Location": "https://loop.example/api/revalidate"}
        )

    _mock_client(monkeypatch, handler)
    r = await revalidate._post(["releases"])
    assert r.ok is False


async def test_revalidate_unconfigured_url_is_failure(monkeypatch):
    monkeypatch.setattr(
        config.settings, "frontend_revalidate_url", "", raising=False
    )
    r = await revalidate._post(["releases"])
    assert r.ok is False and "FRONTEND_REVALIDATE_URL" in r.detail
