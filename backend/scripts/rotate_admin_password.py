"""Securely rotate (reset) an admin account's password and revoke its sessions.

Owner-run rotation / recovery tool. It:
  • reads the target database from the DATABASE_URL environment variable,
  • prompts for the new password interactively (hidden input — never echoed,
    never logged, never committed, never passed on the command line),
  • rejects known-public defaults and too-short values,
  • updates the password hash using the SAME hasher the API uses, and
  • revokes every active refresh token for that admin (forcing re-login
    everywhere).

Usage (run from the `backend/` directory, with the TARGET database in the env;
leave APP_ENV unset/development for the script process — it talks to whichever
DATABASE_URL you give it, so it does not need the full production secret set):

    DATABASE_URL='postgresql+psycopg://…:5432/postgres' \
        PYTHONPATH="$PWD" python -m scripts.rotate_admin_password [admin_email]

After it runs, VERIFY by logging in: the OLD password must fail and the NEW
password must work. This tool never prints the password or the hash.
"""

from __future__ import annotations

import asyncio
import getpass
import os
import sys

from sqlalchemy import select, update

from app.core.config import _KNOWN_INSECURE_SEED_ADMIN_PASSWORDS, settings
from app.core.security import hash_password
from app.db.session import async_session_maker
from app.models.admin_user import AdminUser
from app.models.refresh_token import RefreshToken

MIN_LEN = 12


def _prompt_new_password() -> str:
    while True:
        pw = getpass.getpass("New admin password (hidden): ")
        if len(pw) < MIN_LEN:
            print(f"  Too short — use at least {MIN_LEN} characters.")
            continue
        if pw in _KNOWN_INSECURE_SEED_ADMIN_PASSWORDS:
            print("  That is a known-public default — choose a unique value.")
            continue
        if pw != getpass.getpass("Confirm new password: "):
            print("  Passwords did not match — try again.")
            continue
        return pw


async def _rotate(email: str) -> int:
    async with async_session_maker() as s:
        admin = (
            await s.execute(select(AdminUser).where(AdminUser.email == email))
        ).scalar_one_or_none()
        if admin is None:
            print(f"No admin account found for {email!r}. Nothing changed.")
            return 1
        new_hash = hash_password(_prompt_new_password())
        admin.password_hash = new_hash
        revoked = await s.execute(
            update(RefreshToken)
            .where(RefreshToken.admin_id == admin.id, RefreshToken.revoked.is_(False))
            .values(revoked=True)
        )
        await s.commit()
        print(
            f"Password rotated for {email}. "
            f"Revoked {revoked.rowcount} active session(s)."
        )
        print("Verify now: the OLD password must fail and the NEW one must work.")
        return 0


def main() -> None:
    if not os.environ.get("DATABASE_URL"):
        sys.exit("Set DATABASE_URL to the target database before running.")
    email = (
        sys.argv[1] if len(sys.argv) > 1 else settings.seed_admin_email
    ).lower().strip()
    print(f"Rotating admin password for: {email}")
    print("(input is hidden; nothing is echoed or logged)")
    raise SystemExit(asyncio.run(_rotate(email)))


if __name__ == "__main__":
    main()
