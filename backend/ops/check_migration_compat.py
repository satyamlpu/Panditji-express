#!/usr/bin/env python3
"""Migration-aware deployment safety gate.

Guards against the regression where backend code is deployed that depends on a
database migration not yet applied in production (code-before-schema). It proves
the *current working-tree code* serves the critical read endpoints BOTH:

  * at ``head``                       — post-migration compatibility, and
  * with this change's NEW migrations rolled back — pre-migration compatibility
    (i.e. the state production is in during the window between a backend deploy
    and the migration being applied).

A 5xx from any probed endpoint in either state fails the gate: that is the exact
signature of code reaching for a column/table/row a pending migration adds. 4xx
is fine (validation/not-found are not schema-dependency failures).

Usage:
    python ops/check_migration_compat.py [NEW_REV ...]

NEW_REV... are the Alembic revision ids introduced by this change (CI derives
them from ``git diff`` of ``backend/alembic/versions``). With none given, only
the post-migration state is checked (there is nothing new to roll back).

Requires DATABASE_URL to point at a disposable database (never production).
"""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
import sys
from pathlib import Path

# Safe, non-production app config (mirrors tests/conftest.py). Set before the app
# imports settings. DATABASE_URL must be supplied by the caller (CI's disposable
# PostgreSQL service); this script must never point at production.
os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("OTP_PROVIDER", "dev")
os.environ.setdefault("DEV_OTP_ALLOWED_NUMBERS", "*")
os.environ.setdefault("DEV_OTP_CODE", "000000")
os.environ.setdefault("OTA_VERIFY_ASSET_AVAILABILITY", "0")
os.environ.setdefault("RELEASE_VERIFY_ASSET_AVAILABILITY", "0")

VERSIONS_DIR = Path(__file__).resolve().parent.parent / "alembic" / "versions"
# Ensure the backend package root (…/backend, containing ``app``) is importable
# regardless of cwd/PYTHONPATH, so the --probe subprocess can import the app.
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

# GET endpoints an app or the website hits unauthenticated. The gate fails on
# any 5xx here; 4xx (e.g. 422 for omitted optional params) is acceptable.
PROBE_ENDPOINTS = [
    "/health",
    "/health/db",
    "/api/v1/public/app-releases",
    "/api/v1/public/app-update-policy?app_type=customer&platform=android&version=1.0.0&build=1",
    "/api/v1/public/app-update-policy?app_type=partner&platform=android&version=1.0.0&build=1",
    "/api/v1/public/services",
    "/api/v1/public/categories",
    "/api/v1/public/locations",
]


def _alembic(*args: str) -> None:
    # Use the running interpreter's alembic (works in a venv and in CI alike).
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(VERSIONS_DIR.parent.parent),
        check=True,
    )


def _parse_revisions() -> dict[str, str | None]:
    """revision id -> down_revision for every migration file on disk."""
    rev_re = re.compile(r"^revision\s*(?::\s*str)?\s*=\s*['\"]([^'\"]+)['\"]", re.M)
    down_re = re.compile(r"^down_revision\s*(?::[^=]*)?=\s*(?:['\"]([^'\"]+)['\"]|None)", re.M)
    out: dict[str, str | None] = {}
    for f in VERSIONS_DIR.glob("*.py"):
        text = f.read_text()
        rm = rev_re.search(text)
        if not rm:
            continue
        dm = down_re.search(text)
        out[rm.group(1)] = dm.group(1) if (dm and dm.group(1)) else None
    return out


def _chain_root_down(new_revs: list[str]) -> str | None:
    """The down_revision just below the earliest of the new revisions.

    Downgrading to it leaves every new migration unapplied while keeping all
    prior schema — the exact pre-deploy production state.
    """
    graph = _parse_revisions()
    new = set(new_revs)
    roots = [r for r in new_revs if graph.get(r) not in new]
    if not roots:
        return None
    # If the change adds a linear chain, there is one root; take its parent.
    return graph.get(roots[0])


async def _probe_inproc(label: str) -> int:
    """Hit every endpoint in THIS process; print results, return failure count.

    Run only via the ``--probe`` subprocess entrypoint so each schema state is
    exercised by a FRESH interpreter — matching production, where every deploy is
    a new process that re-evaluates schema-dependent state from scratch (module
    caches/latches do not survive a deploy). Reusing one process across schema
    states would mis-measure that per-process behaviour.
    """
    from httpx import ASGITransport, AsyncClient

    from app.main import app

    failures = 0
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://gate") as client:
        for ep in PROBE_ENDPOINTS:
            try:
                r = await client.get(ep)
                code: object = r.status_code
                bad = r.status_code >= 500
            except Exception as exc:  # a raised exception is as bad as a 5xx
                code = f"EXCEPTION {type(exc).__name__}: {str(exc)[:160]}"
                bad = True
            print(f"  [{label}] {'FAIL' if bad else 'OK  '} {code} {ep}")
            failures += 1 if bad else 0
    return failures


def _probe_subprocess(label: str) -> int:
    """Run the probe leg in a fresh interpreter; return its failure count."""
    proc = subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), "--probe", label],
        cwd=str(VERSIONS_DIR.parent.parent),
    )
    return proc.returncode


def main() -> int:
    # --probe <label>: single-leg worker, runs in a fresh interpreter.
    if len(sys.argv) >= 2 and sys.argv[1] == "--probe":
        label = sys.argv[2] if len(sys.argv) > 2 else "probe"
        return 1 if asyncio.run(_probe_inproc(label)) else 0

    new_revs = [a for a in sys.argv[1:] if a]
    print(f"new migrations in this change: {new_revs or '(none)'}")

    print("== post-migration state: alembic upgrade head ==")
    _alembic("upgrade", "head")
    failures = _probe_subprocess("head")

    if new_revs:
        target = _chain_root_down(new_revs)
        if target is None:
            print("could not resolve a pre-migration target; skipping that leg")
        else:
            print(f"== pre-migration state: alembic downgrade {target} ==")
            _alembic("downgrade", target)
            try:
                failures += _probe_subprocess(f"pre:{target}")
            finally:
                print("== restoring: alembic upgrade head ==")
                _alembic("upgrade", "head")

    if failures:
        print(
            "\n::error::migration-compat gate FAILED — code 5xx'd in a state above. "
            "Backend code must tolerate its new migrations being unapplied "
            "(deploy happens before the migration runs)."
        )
        return 1
    print("\nOK — code serves all probed endpoints with and without the new migrations.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
