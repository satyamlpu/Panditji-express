"""Safe-ordering guard: public release/update feeds must not 500 when the
``distribution`` column (migration c1d2e3f4a5b6) is not yet applied to the DB the
deployed code runs against. When the filter is skipped, the feeds still serve."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

import app.api.routers.public as public


@pytest.mark.asyncio
async def test_feeds_serve_when_distribution_column_absent(client: AsyncClient, monkeypatch):
    # Simulate a database without the distribution column (pre-migration prod).
    async def _not_ready(_session):
        return False

    monkeypatch.setattr(public, "_distribution_filter_ready", _not_ready)

    r = await client.get("/api/v1/public/app-releases")
    assert r.status_code == 200, r.text

    r2 = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.0.1", "build": 4},
    )
    assert r2.status_code == 200, r2.text


@pytest.mark.asyncio
async def test_distribution_filter_latches_true_once_present(client: AsyncClient, monkeypatch):
    # With the column present (test DB has it via migrations), the readiness check
    # returns True and the endpoint still serves normally.
    monkeypatch.setattr(public, "_distribution_ready", False)
    r = await client.get("/api/v1/public/app-releases")
    assert r.status_code == 200, r.text
    assert public._distribution_ready is True  # latched after first sighting
