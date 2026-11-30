"""Request correlation-id middleware behaviour (X-Request-ID)."""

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
