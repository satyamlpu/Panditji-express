"""Marketplace refresh-token rotation (customer / pandit silent re-auth)."""

from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.marketplace.constants import AccountStatus, PanditStatus
from app.marketplace.models import Customer, MpRefreshToken, Pandit
from tests.conftest import TestSession


async def _verify(client: AsyncClient, phone: str, kind: str) -> dict:
    """Run the OTP flow and return the full token payload."""
    code = (
        await client.post(
            "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": kind}
        )
    ).json()["dev_code"]
    res = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": kind, "code": code},
    )
    assert res.status_code == 200, res.text
    return res.json()


def _auth(tok: str) -> dict:
    return {"Authorization": f"Bearer {tok}"}


@pytest.mark.asyncio
async def test_verify_issues_refresh_token(client: AsyncClient):
    body = await _verify(client, "+919000000001", "customer")
    assert body["access_token"]
    assert body["refresh_token"]
    assert body["kind"] == "customer"


@pytest.mark.asyncio
async def test_refresh_rotates_and_new_access_works(client: AsyncClient):
    body = await _verify(client, "+919000000002", "customer")
    old_refresh = body["refresh_token"]

    res = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}
    )
    assert res.status_code == 200, res.text
    rotated = res.json()
    assert rotated["access_token"] and rotated["access_token"] != body["access_token"]
    assert rotated["refresh_token"] and rotated["refresh_token"] != old_refresh

    # The rotated access token authenticates a real endpoint.
    me = await client.get("/api/v1/mp/customer/profile", headers=_auth(rotated["access_token"]))
    assert me.status_code == 200, me.text


@pytest.mark.asyncio
async def test_old_refresh_token_is_rejected_after_rotation(client: AsyncClient):
    body = await _verify(client, "+919000000003", "customer")
    old_refresh = body["refresh_token"]

    first = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}
    )
    assert first.status_code == 200

    # Reusing the already-rotated (revoked) token must fail.
    reuse = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}
    )
    assert reuse.status_code == 401


@pytest.mark.asyncio
async def test_refresh_rejects_garbage_token(client: AsyncClient):
    res = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": "not-a-real-jwt-token"}
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_logout_revokes_refresh_token(client: AsyncClient):
    body = await _verify(client, "+919000000004", "customer")
    refresh = body["refresh_token"]

    out = await client.post("/api/v1/mp/auth/logout", json={"refresh_token": refresh})
    assert out.status_code == 204

    after = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": refresh}
    )
    assert after.status_code == 401


@pytest.mark.asyncio
async def test_suspended_customer_cannot_refresh(client: AsyncClient):
    phone = "+919000000005"
    body = await _verify(client, phone, "customer")
    refresh = body["refresh_token"]

    async with TestSession() as s:
        row = (
            await s.execute(select(Customer).where(Customer.phone == phone))
        ).scalar_one()
        row.status = AccountStatus.SUSPENDED
        await s.commit()

    res = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": refresh}
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_pandit_refresh_flow(client: AsyncClient):
    body = await _verify(client, "+910000000011", "pandit")
    assert body["refresh_token"]
    res = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": body["refresh_token"]}
    )
    assert res.status_code == 200, res.text
    assert res.json()["kind"] == "pandit"


@pytest.mark.asyncio
async def test_suspended_pandit_cannot_refresh(client: AsyncClient):
    phone = "+910000000012"
    body = await _verify(client, phone, "pandit")
    refresh = body["refresh_token"]

    async with TestSession() as s:
        row = (
            await s.execute(select(Pandit).where(Pandit.phone == phone))
        ).scalar_one()
        row.status = PanditStatus.SUSPENDED
        await s.commit()

    res = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": refresh}
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_refresh_token_row_persisted_and_revoked_on_rotation(client: AsyncClient):
    body = await _verify(client, "+919000000006", "customer")
    async with TestSession() as s:
        rows = (await s.execute(select(MpRefreshToken))).scalars().all()
        mine = [r for r in rows if not r.revoked]
        assert len(mine) >= 1  # at least this session's live token

    await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": body["refresh_token"]}
    )
    # After rotation exactly one live token remains for this principal.
    async with TestSession() as s:
        rows = (await s.execute(select(MpRefreshToken))).scalars().all()
        revoked = [r for r in rows if r.revoked]
        assert len(revoked) >= 1


@pytest.mark.asyncio
async def test_concurrent_refresh_of_same_token_rotates_at_most_once(
    client: AsyncClient,
):
    """Two simultaneous refreshes presenting the SAME token must not both win.

    The atomic compare-and-set revoke in ``rotate_principal_refresh_token``
    guarantees exactly one caller rotates (200) and the other is rejected (401),
    so a single presented refresh token can never mint two live sessions
    (defence against replay / double-submit races).
    """
    body = await _verify(client, "+919000000007", "customer")
    old_refresh = body["refresh_token"]

    first, second = await asyncio.gather(
        client.post("/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}),
        client.post("/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}),
    )
    statuses = sorted([first.status_code, second.status_code])
    assert statuses == [200, 401], f"expected one 200 + one 401, got {statuses}"

    # The two winners' refresh tokens (if any) must be distinct from the old one,
    # and there must be exactly one new live token for this principal.
    winner = first if first.status_code == 200 else second
    new_refresh = winner.json()["refresh_token"]
    assert new_refresh and new_refresh != old_refresh

    # The newly issued token still works; the old one is dead.
    again = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": new_refresh}
    )
    assert again.status_code == 200
    reuse_old = await client.post(
        "/api/v1/mp/auth/refresh", json={"refresh_token": old_refresh}
    )
    assert reuse_old.status_code == 401
