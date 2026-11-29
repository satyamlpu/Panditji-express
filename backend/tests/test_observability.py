"""Correlation-id middleware and the error-envelope contract."""

from __future__ import annotations

from httpx import AsyncClient


async def test_health_response_carries_request_id_header(client: AsyncClient) -> None:
    res = await client.get("/health")
    assert res.status_code == 200
    rid = res.headers.get("X-Request-ID")
    assert rid and len(rid) >= 8


async def test_inbound_request_id_is_echoed(client: AsyncClient) -> None:
    res = await client.get("/health", headers={"X-Request-ID": "trace-abc-123"})
    assert res.headers.get("X-Request-ID") == "trace-abc-123"


async def test_malicious_request_id_is_replaced(client: AsyncClient) -> None:
    # A header with unsafe characters must not be reflected verbatim.
    res = await client.get("/health", headers={"X-Request-ID": "bad id\r\nSet-Cookie: x"})
    echoed = res.headers.get("X-Request-ID")
    assert echoed and echoed != "bad id\r\nSet-Cookie: x"
    assert all(c.isalnum() or c in "-_." for c in echoed)


async def test_error_envelope_shape_and_request_id(client: AsyncClient) -> None:
    res = await client.get("/api/v1/public/services/does-not-exist")
    assert res.status_code == 404
    body = res.json()
    assert set(body["error"].keys()) == {"code", "message", "details", "request_id"}
    assert body["error"]["code"] == "not_found"
    assert body["error"]["request_id"] == res.headers.get("X-Request-ID")
