"""Discovery liveness window + null-coordinate safety.

Regression cover for the production "no Pandits shown" blocker: both live
partners were approved + online with base coordinates and capabilities, but
their heartbeats were 5-9 minutes old, so the old 120s freshness cutoff
silently excluded everyone. The window is now 300s (``HEARTBEAT_FRESH_SECONDS``),
which tolerates normal mobile-lifecycle gaps while still dropping partners who
have truly gone away. Also guards the ``base_lng IS NULL`` crash that would
500 the whole endpoint and hide every partner.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select

from app.marketplace.dispatch import HEARTBEAT_FRESH_SECONDS
from app.marketplace.models import Pandit
from app.models.service import Service
from tests.conftest import TestSession
from tests.test_marketplace import LAT, LNG, _make_pandit


@pytest_asyncio.fixture
async def service_id() -> str:
    async with TestSession() as s:
        svc = (
            await s.execute(select(Service).where(Service.slug == "published-puja"))
        ).scalar_one()
        return str(svc.id)


async def _set_heartbeat(phone: str, age_seconds: int) -> None:
    async with TestSession() as s:
        p = (await s.execute(select(Pandit).where(Pandit.phone == phone))).scalar_one()
        p.last_heartbeat = datetime.now(UTC) - timedelta(seconds=age_seconds)
        await s.commit()


async def _null_lng(phone: str) -> None:
    async with TestSession() as s:
        p = (await s.execute(select(Pandit).where(Pandit.phone == phone))).scalar_one()
        p.base_lng = None
        await s.commit()


async def _search(client: AsyncClient) -> list[dict]:
    r = await client.get(
        "/api/v1/mp/discovery/pandits",
        params={"service_slug": "published-puja", "lat": LAT, "lng": LNG},
    )
    assert r.status_code == 200, r.text
    return r.json()


async def test_window_is_300s() -> None:
    # The production fix: 120s was too tight for real mobile clients.
    assert HEARTBEAT_FRESH_SECONDS == 300


async def test_recent_but_over_old_120s_window_is_still_shown(
    client: AsyncClient, service_id
):
    """A 150s-old heartbeat (excluded by the old 120s cutoff) is now visible."""
    await _make_pandit("+910000008001", LAT, LNG, service_id)
    await _set_heartbeat("+910000008001", 150)
    assert len(await _search(client)) == 1


async def test_within_300s_window_is_shown(client: AsyncClient, service_id):
    await _make_pandit("+910000008002", LAT, LNG, service_id)
    await _set_heartbeat("+910000008002", HEARTBEAT_FRESH_SECONDS - 30)
    assert len(await _search(client)) == 1


async def test_beyond_300s_window_is_excluded(client: AsyncClient, service_id):
    """A partner who has truly gone away is still excluded — liveness holds."""
    await _make_pandit("+910000008003", LAT, LNG, service_id)
    await _set_heartbeat("+910000008003", HEARTBEAT_FRESH_SECONDS + 60)
    assert await _search(client) == []


async def test_null_base_lng_does_not_crash_the_endpoint(client: AsyncClient, service_id):
    """A half-located partner must be skipped, not 500 the whole request."""
    # One good partner + one approved/online/fresh partner with base_lng NULL.
    await _make_pandit("+910000008004", LAT, LNG, service_id)
    await _make_pandit("+910000008005", LAT, LNG, service_id)
    await _null_lng("+910000008005")
    items = await _search(client)
    # Endpoint returns 200 (asserted in _search) and shows only the good partner.
    assert len(items) == 1
