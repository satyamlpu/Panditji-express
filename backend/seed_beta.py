"""Idempotent seed for the internal BETA backend (DEV OTP provider).

Seeds ONLY placeholder/demo data — it NEVER copies production data:
  1. content   — admin + service categories/services/settings (seed.py)
  2. marketplace— approved Kanpur pandits, a SUBMITTED applicant (for the CRM
     approval flow) and a test customer (seed_marketplace.py)
  3. DEV-OTP test accounts — ensures every number in DEV_OTP_ALLOWED_NUMBERS has
     a customer profile so an authorised tester lands in a usable state.

Hard guard: refuses to run when APP_ENV=production. Run it only against an
ISOLATED beta database (a SEPARATE Supabase project), never the production DB.

Usage (after `alembic upgrade head` against the beta DB):

    APP_ENV=beta DATABASE_URL=<beta session-pooler URL> \
    OTP_PROVIDER=dev DEV_OTP_CODE=<secret> \
    DEV_OTP_ALLOWED_NUMBERS=+91...,+91... \
    python seed_beta.py
"""

from __future__ import annotations

import asyncio

from sqlalchemy import select

import seed as content_seed
import seed_marketplace as mp_seed
from app.core.config import settings
from app.db.session import async_session_maker
from app.marketplace.models import Customer


async def _ensure_allowlisted_customers() -> list[str]:
    """Ensure each DEV-OTP allowlisted number has a customer profile. Skips the
    "*" wildcard (not a real number). Idempotent."""
    numbers = [n for n in settings.dev_otp_allowlist if n != "*"]
    created: list[str] = []
    if not numbers:
        return created
    async with async_session_maker() as s:
        for phone in numbers:
            existing = (
                await s.execute(select(Customer).where(Customer.phone == phone))
            ).scalar_one_or_none()
            if existing is None:
                s.add(Customer(phone=phone, name="Beta Tester", language="Hindi"))
                created.append(phone)
        await s.commit()
    return created


async def _seed() -> None:
    if settings.is_production:
        raise SystemExit(
            "Refusing to run seed_beta.py with APP_ENV=production. This seeds "
            "placeholder data and must only touch an isolated beta database."
        )
    print(f"Seeding BETA (APP_ENV={settings.app_env}, OTP_PROVIDER={settings.otp_provider})")
    await content_seed._seed()      # admin + categories/services/settings
    await mp_seed._seed()           # approved pandits + SUBMITTED applicant + test customer
    created = await _ensure_allowlisted_customers()
    allow = [n for n in settings.dev_otp_allowlist if n != "*"]
    print("Beta seed complete.")
    print(f"  DEV-OTP allowlist: {allow or '(none set — set DEV_OTP_ALLOWED_NUMBERS)'}")
    print(f"  New beta tester customers: {created or '(all already present)'}")
    print("  Approved pandits + one SUBMITTED applicant seeded (CRM-approval testable).")


if __name__ == "__main__":
    asyncio.run(_seed())
