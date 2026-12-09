"""Account & data deletion — in-app (authenticated, immediate) + web (request)."""

from __future__ import annotations

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.marketplace.constants import BookingStatus
from app.marketplace.models import (
    AccountDeletionRequest,
    Booking,
    MpRefreshToken,
    PushToken,
)
from tests.conftest import TestSession


def _auth(tok: str) -> dict:
    return {"Authorization": f"Bearer {tok}"}


async def _token(client: AsyncClient, phone: str, kind: str = "customer") -> tuple[str, str]:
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
    body = res.json()
    return body["access_token"], body["id"]


@pytest.mark.asyncio
async def test_customer_in_app_deletion_erases_and_revokes(client: AsyncClient):
    tok, cid = await _token(client, "+919900000001", "customer")
    await client.patch("/api/v1/mp/customer/profile", headers=_auth(tok), json={"name": "Asha"})
    await client.post(
        "/api/v1/mp/customer/push-token",
        headers=_auth(tok),
        json={"token": "ExponentPushToken[delete-me-123]", "platform": "android"},
    )

    r = await client.post("/api/v1/mp/customer/account/delete", headers=_auth(tok))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "completed"

    # The access token no longer grants access (account suspended on re-read).
    prof = await client.get("/api/v1/mp/customer/profile", headers=_auth(tok))
    assert prof.status_code in (401, 403)

    async with TestSession() as s:
        import uuid as _uuid

        cuid = _uuid.UUID(cid)
        tokens = (
            await s.execute(select(PushToken).where(PushToken.principal_id == cuid))
        ).scalars().all()
        assert tokens == []
        refresh = (
            await s.execute(
                select(MpRefreshToken).where(MpRefreshToken.principal_id == cuid)
            )
        ).scalars().all()
        assert refresh and all(t.revoked for t in refresh)
        reqs = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.principal_id == cuid
                )
            )
        ).scalars().all()
        assert len(reqs) == 1
        assert reqs[0].status == "completed" and reqs[0].source == "in_app"
        assert reqs[0].contact is None  # no personal data retained on the record


@pytest.mark.asyncio
async def test_deletion_blocked_by_active_booking(client: AsyncClient):
    tok, _cid = await _token(client, "+919900000002", "customer")
    booked = await client.post(
        "/api/v1/mp/customer/bookings",
        headers=_auth(tok),
        json={
            "service_slug": "published-puja",
            "mode": "immediate",
            "address_line": "Test addr, Kanpur",
            "lat": 26.45,
            "lng": 80.33,
        },
    )
    assert booked.status_code == 201, booked.text
    bid = booked.json()["id"]

    # Force a deterministically non-terminal state regardless of dispatch outcome.
    async with TestSession() as s:
        import uuid as _uuid

        row = (
            await s.execute(select(Booking).where(Booking.id == _uuid.UUID(bid)))
        ).scalar_one()
        row.status = BookingStatus.CONFIRMED
        await s.commit()

    r = await client.post("/api/v1/mp/customer/account/delete", headers=_auth(tok))
    assert r.status_code == 409, r.text
    assert r.json()["error"]["code"] == "active_bookings"


@pytest.mark.asyncio
async def test_pandit_in_app_deletion(client: AsyncClient):
    tok, _pid = await _token(client, "+919900000003", "pandit")
    r = await client.post("/api/v1/mp/partner/account/delete", headers=_auth(tok))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "completed"
    prof = await client.get("/api/v1/mp/partner/profile", headers=_auth(tok))
    assert prof.status_code in (401, 403)


@pytest.mark.asyncio
async def test_public_web_deletion_request_records(client: AsyncClient):
    r = await client.post(
        "/api/v1/public/account-deletion-request",
        json={"app_type": "customer", "contact": "+919900000009"},
    )
    assert r.status_code == 201, r.text
    async with TestSession() as s:
        rows = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.source == "web"
                )
            )
        ).scalars().all()
        assert any(x.contact == "+919900000009" and x.status == "requested" for x in rows)


@pytest.mark.asyncio
async def test_authenticated_deletion_is_isolated_to_caller(client: AsyncClient):
    """Deleting A must not touch B's data, and B keeps working."""
    tok_a, aid = await _token(client, "+919900000011", "customer")
    tok_b, bid = await _token(client, "+919900000012", "customer")
    await client.patch("/api/v1/mp/customer/profile", headers=_auth(tok_a), json={"name": "Asha"})
    await client.patch("/api/v1/mp/customer/profile", headers=_auth(tok_b), json={"name": "Bhavna"})
    await client.post(
        "/api/v1/mp/customer/push-token",
        headers=_auth(tok_b),
        json={"token": "ExponentPushToken[keep-b-456]", "platform": "android"},
    )

    r = await client.post("/api/v1/mp/customer/account/delete", headers=_auth(tok_a))
    assert r.status_code == 200, r.text

    # B is entirely unaffected: still authenticates, name + push token intact.
    prof_b = await client.get("/api/v1/mp/customer/profile", headers=_auth(tok_b))
    assert prof_b.status_code == 200, prof_b.text
    assert prof_b.json()["name"] == "Bhavna"

    import uuid as _uuid

    async with TestSession() as s:
        b_tokens = (
            await s.execute(select(PushToken).where(PushToken.principal_id == _uuid.UUID(bid)))
        ).scalars().all()
        assert len(b_tokens) == 1  # B's token preserved
        a_reqs = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.principal_id == _uuid.UUID(aid)
                )
            )
        ).scalars().all()
        assert len(a_reqs) == 1  # only A recorded
        b_reqs = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.principal_id == _uuid.UUID(bid)
                )
            )
        ).scalars().all()
        assert b_reqs == []


@pytest.mark.asyncio
async def test_second_deletion_is_blocked_after_suspension(client: AsyncClient):
    """Duplicate deletion is a no-op: the suspended account can't re-authenticate."""
    tok, _cid = await _token(client, "+919900000013", "customer")
    r1 = await client.post("/api/v1/mp/customer/account/delete", headers=_auth(tok))
    assert r1.status_code == 200, r1.text
    # The same access token is now rejected (status suspended, re-read on auth),
    # so a repeat delete cannot run twice.
    r2 = await client.post("/api/v1/mp/customer/account/delete", headers=_auth(tok))
    assert r2.status_code in (401, 403), r2.text

    import uuid as _uuid

    async with TestSession() as s:
        reqs = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.principal_id == _uuid.UUID(_cid)
                )
            )
        ).scalars().all()
        assert len(reqs) == 1  # exactly one completion record, not two


@pytest.mark.asyncio
async def test_web_deletion_request_honeypot_silently_ok(client: AsyncClient):
    r = await client.post(
        "/api/v1/public/account-deletion-request",
        json={"app_type": "partner", "contact": "+910000000000", "website": "bot"},
    )
    assert r.status_code == 201
    async with TestSession() as s:
        rows = (
            await s.execute(
                select(AccountDeletionRequest).where(
                    AccountDeletionRequest.contact == "+910000000000"
                )
            )
        ).scalars().all()
        assert rows == []  # honeypot → no row created