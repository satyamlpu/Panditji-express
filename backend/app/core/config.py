"""Application settings, loaded from the environment (.env) via pydantic-settings.

Everything here is server-side. Secrets never leave the backend process.
Adapted from the FlowDesk foundation (same security posture), trimmed to the
needs of a content-driven public site + admin.
"""

from __future__ import annotations

import logging
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# A deployment that still uses any of these values in production is
# misconfigured; the app refuses to start rather than silently run on a
# known-public secret (JWT forgery, payment-webhook forgery, cache poisoning).
_INSECURE_JWT_SECRET = "change-me-in-production"
_INSECURE_WEBHOOK_SECRET = "dev-mock-payment-secret"
_INSECURE_REVALIDATE_SECRET = "change-me-revalidate-secret"
# Public default admin password placeholder (from seed.py). Not a boot-blocker —
# it only affects seeding, and the live admin row may already differ — but a
# known-public default in production is a serious risk, so we warn loudly and the
# bootstrap (seed.py) refuses to create an admin with it in production.
# `_KNOWN_INSECURE_SEED_ADMIN_PASSWORDS` also carries historically-published
# values, so an environment still set to an old leaked default is still caught.
_DEFAULT_SEED_ADMIN_PASSWORD = "change-me-seed-admin-password"
_KNOWN_INSECURE_SEED_ADMIN_PASSWORDS = frozenset({_DEFAULT_SEED_ADMIN_PASSWORD, "Admin!Pandit123"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # App. Only "production" is treated as production (fail-closed rules below);
    # "development", "staging" and "beta" are all non-production, so the internal
    # beta backend may run the dev OTP provider against an isolated beta database.
    app_env: str = "development"
    debug: bool = True
    app_name: str = "Pandit Ji Express"

    # Database — one URL shared by the async app engine and sync Alembic engine.
    database_url: str = "sqlite+aiosqlite:///./panditji.db"

    # JWT
    jwt_secret: str = _INSECURE_JWT_SECRET
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # Refresh cookie
    cookie_secure: bool = False
    cookie_samesite: str = "lax"

    # CORS
    cors_origins: str = "http://localhost:3000"

    # Rate limiting. Defaults to an in-process limiter (fine for a single
    # instance). For horizontal / serverless scale set REDIS_URL (redis.asyncio)
    # or the Upstash REST pair below; the limiter then shares state across every
    # instance. The call sites never change.
    rate_limit_login_per_min: int = 10
    rate_limit_enquiry_per_hour: int = 8
    redis_url: str = ""
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    # OTP hashing pepper. OTP codes are stored as HMAC-SHA256(key, "phone:code").
    # The key is this pepper if set, otherwise JWT_SECRET (already required to be
    # non-default in production), so a leaked OTP table cannot be brute-forced
    # without also holding the server secret. Rotating it only invalidates the
    # few OTPs still inside their 5-minute TTL.
    otp_pepper: str = ""

    # Error monitoring (Sentry). No-op while unset, so dev and CI stay offline;
    # set SENTRY_DSN in production to capture unhandled errors.
    sentry_dsn: str = ""
    sentry_traces_sample_rate: float = 0.0

    # On-demand revalidation of the Next.js frontend
    frontend_revalidate_url: str = "http://localhost:3000/api/revalidate"
    revalidate_secret: str = _INSECURE_REVALIDATE_SECRET

    # Public site base URL (sitemap / canonicals / JSON-LD)
    site_url: str = "http://localhost:3000"

    # Seed admin
    seed_admin_email: str = "admin@panditjiexpress.in"
    seed_admin_password: str = _DEFAULT_SEED_ADMIN_PASSWORD

    # Shared secret for the scheduled-booking dispatch endpoint. Empty by default,
    # which DISABLES the endpoint (503). Set it in prod and have an external cron
    # (Vercel Cron / GitHub Action) POST with the `X-Scheduler-Token` header so
    # scheduled bookings dispatch at their time. No background worker required.
    scheduler_secret: str = ""

    # Narrowly scoped, revocable credential for the CI release-registration hook
    # (POST /api/v1/admin/app-releases/register-build). Empty = disabled, so only
    # a full admin JWT can register a build (today's behaviour — no regression).
    # Set it in prod and store the same value as the GitHub Actions secret
    # BACKEND_RELEASE_TOKEN, so CI registers draft builds WITHOUT a personal,
    # expiring admin session token. Rotate the value to revoke. Scope is limited
    # to creating DRAFT, inactive releases — it can never publish.
    release_registration_token: str = ""

    # Self-hosted OTA (Expo Updates). Server-side owner-approval gate for
    # PRODUCTION publication, independent of GitHub environment protection.
    # Comma-separated allowlist of owner emails; a production OTA update can be
    # approved/published only by an admin whose email is listed here. Empty =>
    # production publication is refused (fail-closed; never silently publish).
    ota_owner_emails: str = ""
    # Directory holding the PUBLIC code-signing certificates the apps embed, one
    # per app_type (customer.pem / partner.pem). Used to verify a stored
    # manifest's signature BEFORE it goes live. Public certs only — no secret.
    ota_cert_dir: str = ""
    # Before an OTA manifest goes live, verify its launch-asset URL is publicly
    # reachable (HTTP 200/206). Prevents activating an update whose GitHub Release
    # is still a draft (asset URLs 404) — which would hand clients a manifest that
    # points at a bundle they cannot download. A read-only HEAD / 1-byte ranged
    # GET: no secret is sent and the binary is never routed through the backend.
    # Set to 0 only in dev/test, where asset hosts are not real.
    ota_verify_asset_availability: bool = True
    # Bound on the pre-activation reachability probe (seconds).
    ota_asset_check_timeout_seconds: float = 6.0

    # Same guard for native app-release listings (the /download pages + update
    # policy): a release may not be published/activated unless its download_url is
    # PUBLICLY reachable, so the site never advertises a draft/not-yet-public APK.
    # Set to 0 only in dev/test. Root-cause fix for premature CRM activation.
    release_verify_asset_availability: bool = True
    release_asset_check_timeout_seconds: float = 6.0

    @property
    def ota_owner_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.ota_owner_emails.split(",") if e.strip()}

    # Marketplace payments (mock gateway in dev). The webhook secret signs the
    # provider callback; a real gateway (e.g. Razorpay) replaces the mock while
    # the verification + idempotency + ledger flow stays the same.
    payment_webhook_secret: str = _INSECURE_WEBHOOK_SECRET
    platform_commission_percent: float = 15.0
    gateway_fee_percent: float = 2.0
    # Payment provider adapter: "mock" (dev/sandbox) or "razorpay" (prod). The
    # ledger/idempotency/webhook-verify flow is identical; only signature scheme
    # and order creation differ. Live keys come from the environment.
    payment_provider: str = "mock"
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    # Razorpay webhook HMAC secret. Razorpay signs the X-Razorpay-Signature
    # header as HMAC-SHA256(webhook_secret, <raw request body>). Empty by default
    # (mock gateway); when PAYMENT_PROVIDER=razorpay this must be set or the
    # Razorpay webhook endpoint returns a clear feature-disabled error (it never
    # crashes and never accepts an unverifiable callback).
    razorpay_webhook_secret: str = ""
    # Razorpay REST base (overridable for a sandbox/mock endpoint in tests).
    razorpay_base_url: str = "https://api.razorpay.com/v1"

    # ── OTP authentication provider ──────────────────────────────────────────
    # The OTP flow (phone → code → verify → JWT) is served by ONE env-selected
    # provider. Switching providers is a backend env change only — no mobile
    # rebuild — because both apps and the auth routes are provider-agnostic.
    #   "dev"   — internal testing only. Accepts a server-configured secret code
    #             (DEV_OTP_CODE) for an explicit allowlist of numbers
    #             (DEV_OTP_ALLOWED_NUMBERS). REFUSED in production (fail-closed).
    #   "msg91" — real SMS OTP via MSG91's DLT flow API (production).
    # Never auto-falls back between providers. See validate_runtime().
    otp_provider: str = "dev"

    # PRE-LAUNCH authorization gate. The dev provider is normally REFUSED in
    # production (fail-closed). Setting PRELAUNCH_DEV_OTP=enabled is an explicit,
    # auditable opt-in that permits OTP_PROVIDER=dev to run in production for the
    # DEV_OTP_ALLOWED_NUMBERS allowlist ONLY (strong code, all limits, no staff
    # access, no wildcard). Unset/any-other-value → unchanged fail-closed. This
    # never affects the commercial MSG91 mode, which still rejects dev.
    prelaunch_dev_otp: str = ""

    # DEV provider. The accepted code is this server-side secret — NEVER
    # hardcoded in source and NEVER shipped in a mobile bundle. If it is unset
    # while the dev provider is selected, the provider refuses to operate.
    dev_otp_code: str = ""
    # Comma-separated allowlist of E.164 numbers the dev provider will serve.
    # Empty = dev provider disabled (fail-closed). The literal "*" allows any
    # number and is honoured ONLY outside production (local/CI convenience).
    dev_otp_allowed_numbers: str = ""
    # Whether the dev provider echoes the code in the OTP-request response.
    # Convenient for local/CI self-service; set false in a shared beta so testers
    # must know DEV_OTP_CODE out-of-band. Always suppressed in production.
    dev_otp_echo: bool = True

    # OTP lifetime, verification-attempt cap and resend cooldown. Apply to every
    # provider (dev + msg91); enforced server-side on the persisted OTP row.
    otp_ttl_minutes: int = 5
    otp_max_verify_attempts: int = 5
    otp_resend_cooldown_seconds: int = 30

    # SMS / OTP delivery transport used by the MSG91 provider. Live credentials
    # come from the environment and a DLT-approved template. (The legacy
    # SMS_PROVIDER switch below is retained for backward compatibility; the OTP
    # provider is now selected by OTP_PROVIDER above.)
    sms_provider: str = "none"
    msg91_auth_key: str = ""
    msg91_sender_id: str = ""
    msg91_dlt_template_id: str = ""
    # MSG91 flow/OTP API base. Overridable for a sandbox/mock endpoint in tests.
    msg91_base_url: str = "https://control.msg91.com/api/v5"

    # Geo matching backend for dispatch eligibility. "haversine" scans in Python
    # (dev/SQLite, correct but O(n)); "postgis" uses an indexed ST_DWithin radius
    # filter (production, requires the PostGIS migration). Ranking is identical.
    geo_backend: str = "haversine"

    # ── Google Maps (server-side geocoding + routing) ─────────────────────────
    # Server key for the Geocoding and Distance Matrix / Directions APIs, used by
    # the gated /mp/geo endpoints. Empty by default → those endpoints return a
    # clear feature-disabled response rather than guessing. A straight-line
    # (haversine) distance is NEVER presented as a road distance; routing is only
    # served when this key is set. Overridable base URL for tests/mocks.
    google_maps_server_key: str = ""
    google_maps_base_url: str = "https://maps.googleapis.com/maps/api"

    # ── Push delivery (in-app notification fan-out) ───────────────────────────
    # Transport that pushes to the registered Expo/FCM tokens in mp_push_token.
    # "none" (default) preserves current behaviour — notifications are persisted
    # in-app but nothing is sent. "expo" delivers to Expo push tokens; the Expo
    # access token is optional (Expo accepts unauthenticated sends) and a FCM/
    # APNs transport can be layered later. With no transport configured the send
    # path logs and no-ops, so a Notification is never blocked by delivery.
    push_provider: str = "none"
    expo_access_token: str = ""
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"

    # KYC verification document storage. Files are private (never a public URL).
    # "local" writes under STORAGE_LOCAL_DIR (fine for dev / single host);
    # "supabase" stores objects in a private Supabase Storage bucket via the
    # service-role key (production; survives serverless/ephemeral filesystems).
    storage_backend: str = "local"
    storage_local_dir: str = "./uploads/kyc"
    supabase_url: str = ""
    supabase_service_key: str = ""
    supabase_storage_bucket: str = "kyc-private"
    # Hard cap on a single uploaded KYC file, in bytes. Default 10 MB.
    verification_max_upload_bytes: int = 10 * 1024 * 1024

    # Public marketing media / Media Library (service/category thumbnails,
    # homepage/banner images). Unlike KYC, these ARE served from a public URL —
    # kept in a SEPARATE store from the private KYC bucket above. "local" writes
    # under MEDIA_LOCAL_DIR and serves via the /uploads mount; "supabase" stores
    # objects in a PUBLIC Supabase Storage bucket (survives serverless).
    media_storage_backend: str = "local"
    media_local_dir: str = "./uploads/media"
    supabase_media_bucket: str = "media-public"
    # Optional CDN / public base URL placed in front of media (e.g. a Supabase
    # public object URL or a CDN). When blank, local media is served from the
    # backend's own origin.
    media_public_base_url: str = ""

    # Public APK distribution bucket (see docs/operations/APK-DISTRIBUTION.md).
    # SEPARATE from KYC (private) and media (images). Artifacts are stored at
    # versioned, never-overwritten paths; the backend only records the resulting
    # HTTPS URL + SHA-256 on the release — it does not stream large APKs itself.
    supabase_app_releases_bucket: str = "app-releases"
    # Hard cap on a single uploaded marketing image, in bytes. Default 8 MB.
    media_max_upload_bytes: int = 8 * 1024 * 1024
    # Legacy alias (release/full): the directory the public media proxy endpoint
    # (/api/v1/public/media/{id}) and marketplace.storage.get_media_storage read
    # from. Same default dir as media_local_dir, so the proxy read path keeps
    # working alongside the Media Library's direct-URL serving.
    media_storage_local_dir: str = "./uploads/media"

    @field_validator("database_url")
    @classmethod
    def _normalize_db_url(cls, v: str) -> str:
        """Managed Postgres hosts hand out `postgres://`/`postgresql://` URLs.
        SQLAlchemy needs an explicit driver, so normalise to async psycopg."""
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://") :]
        if v.startswith("postgresql://"):
            v = "postgresql+psycopg://" + v[len("postgresql://") :]
        return v

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def dev_otp_allowlist(self) -> list[str]:
        """Parsed DEV_OTP_ALLOWED_NUMBERS (trimmed, non-empty entries)."""
        return [n.strip() for n in self.dev_otp_allowed_numbers.split(",") if n.strip()]

    @property
    def prelaunch_dev_otp_enabled(self) -> bool:
        """Whether the explicit pre-launch dev-OTP gate is turned on."""
        return self.prelaunch_dev_otp.strip().lower() == "enabled"

    @property
    def dev_otp_allowed_here(self) -> bool:
        """Whether the dev OTP provider may operate in the current environment:
        always outside production; in production ONLY behind the explicit
        pre-launch gate."""
        return (not self.is_production) or self.prelaunch_dev_otp_enabled

    def dev_otp_allows(self, phone: str) -> bool:
        """Whether the dev provider may serve ``phone``.

        ``*`` is a wildcard honoured ONLY outside production (never in a
        production pre-launch window — there the allowlist must be explicit).
        Otherwise the number must match an explicit allowlist entry exactly.
        """
        allow = self.dev_otp_allowlist
        if "*" in allow and not self.is_production:
            return True
        return phone.strip() in allow

    @property
    def sync_database_url(self) -> str:
        """Synchronous URL for Alembic.

        Only the async-only SQLite driver is stripped (``pysqlite`` is the sync
        default). psycopg 3 serves both sync and async, so ``+psycopg`` is kept —
        dropping it would fall back to psycopg2, which this project does not ship.
        """
        return self.database_url.replace("+aiosqlite", "")

    def validate_runtime(self) -> None:
        """Fail fast on an unsafe production configuration (called at startup).

        A production process may not boot while any security-critical secret is
        still its public default, and never with verbose error bodies on.
        """
        # ── OTP provider (runs in EVERY environment: fail-closed selection) ───
        provider = (self.otp_provider or "").strip().lower()
        if provider not in ("dev", "msg91", "hybrid"):
            raise RuntimeError(
                f"OTP_PROVIDER={self.otp_provider!r} is invalid. Set OTP_PROVIDER="
                "dev (internal testing), msg91 (live SMS), or hybrid (live SMS for "
                "the public + a fixed code for the DEV_OTP_ALLOWED_NUMBERS reviewer "
                "allowlist only — no universal bypass)."
            )
        if self.is_production and provider == "dev":
            # The dev provider is a testing backdoor (fixed secret code). It is
            # forbidden in production UNLESS the explicit pre-launch gate is set —
            # an auditable opt-in. We never silently fall back from msg91 to dev.
            if not self.prelaunch_dev_otp_enabled:
                raise RuntimeError(
                    "OTP_PROVIDER=dev is forbidden in production. Either set "
                    "OTP_PROVIDER=msg91 with real MSG91 credentials, or opt in "
                    "explicitly with PRELAUNCH_DEV_OTP=enabled (allowlist-gated)."
                )
            # Pre-launch mode is authorized — refuse to boot unless it is SAFELY
            # configured (strong code, explicit allowlist, no wildcard).
            problems: list[str] = []
            code = self.dev_otp_code.strip()
            if not code:
                problems.append("DEV_OTP_CODE is unset")
            elif not (6 <= len(code) <= 8):
                # The verify field accepts 4–8 chars; require 6–8 in prod so the
                # pre-launch secret is harder to guess yet still submittable.
                problems.append("DEV_OTP_CODE must be 6 to 8 characters")
            allow = self.dev_otp_allowlist
            if not allow:
                problems.append("DEV_OTP_ALLOWED_NUMBERS is empty")
            if "*" in allow:
                problems.append("DEV_OTP_ALLOWED_NUMBERS must not contain '*'")
            if problems:
                raise RuntimeError(
                    "PRELAUNCH_DEV_OTP=enabled in production but misconfigured: "
                    + "; ".join(problems)
                    + ". Fix or unset PRELAUNCH_DEV_OTP to stay fail-closed."
                )
        if self.is_production and provider == "msg91":
            missing = [
                name
                for name, value in (
                    ("MSG91_AUTH_KEY", self.msg91_auth_key),
                    ("MSG91_SENDER_ID", self.msg91_sender_id),
                    ("MSG91_DLT_TEMPLATE_ID", self.msg91_dlt_template_id),
                )
                if not value.strip()
            ]
            if missing:
                raise RuntimeError(
                    "OTP_PROVIDER=msg91 in production but required credentials "
                    "are missing: " + ", ".join(missing) + ". Refusing to start "
                    "rather than silently disabling OTP delivery."
                )
        if self.is_production and provider == "hybrid":
            # Hybrid = live SMS for the public (MSG91) + a fixed code for the
            # explicit DEV_OTP_ALLOWED_NUMBERS reviewer allowlist ONLY. It is the
            # post-launch "Google reviewer can still sign in" mode. It is NOT a
            # universal bypass: every number off the allowlist is served a real
            # random code over MSG91. Refuse to boot unless BOTH paths are safely
            # configured (strong fixed code, explicit allowlist, no wildcard, and
            # real MSG91 credentials).
            problems = []
            code = self.dev_otp_code.strip()
            if not code:
                problems.append("DEV_OTP_CODE is unset")
            elif not (6 <= len(code) <= 8):
                problems.append("DEV_OTP_CODE must be 6 to 8 characters")
            allow = self.dev_otp_allowlist
            if not allow:
                problems.append("DEV_OTP_ALLOWED_NUMBERS is empty")
            if "*" in allow:
                problems.append("DEV_OTP_ALLOWED_NUMBERS must not contain '*'")
            missing = [
                name
                for name, value in (
                    ("MSG91_AUTH_KEY", self.msg91_auth_key),
                    ("MSG91_SENDER_ID", self.msg91_sender_id),
                    ("MSG91_DLT_TEMPLATE_ID", self.msg91_dlt_template_id),
                )
                if not value.strip()
            ]
            if missing:
                problems.append("MSG91 credentials missing: " + ", ".join(missing))
            if problems:
                raise RuntimeError(
                    "OTP_PROVIDER=hybrid in production but misconfigured: "
                    + "; ".join(problems)
                    + ". Fix the configuration or switch to OTP_PROVIDER=msg91."
                )
        if not self.is_production and provider == "dev":
            # Not fatal in dev, but a misconfigured dev provider will reject every
            # request at runtime — warn so it's obvious why.
            log = logging.getLogger("panditji.config")
            if not self.dev_otp_code.strip():
                log.warning(
                    "OTP_PROVIDER=dev but DEV_OTP_CODE is unset — the dev OTP "
                    "provider will refuse every request until it is set."
                )
            if not self.dev_otp_allowlist:
                log.warning(
                    "OTP_PROVIDER=dev but DEV_OTP_ALLOWED_NUMBERS is empty — no "
                    "number is authorised; every OTP request will be rejected."
                )
            elif "*" in self.dev_otp_allowlist:
                log.warning(
                    "DEV_OTP_ALLOWED_NUMBERS=* — the dev OTP provider will serve "
                    "ANY number. Use an explicit allowlist outside local/CI."
                )

        if not self.is_production:
            return
        insecure = [
            name
            for name, value, placeholder in (
                ("JWT_SECRET", self.jwt_secret, _INSECURE_JWT_SECRET),
                (
                    "PAYMENT_WEBHOOK_SECRET",
                    self.payment_webhook_secret,
                    _INSECURE_WEBHOOK_SECRET,
                ),
                ("REVALIDATE_SECRET", self.revalidate_secret, _INSECURE_REVALIDATE_SECRET),
            )
            if value == placeholder
        ]
        if insecure:
            raise RuntimeError(
                "Refusing to start in production with default secrets: "
                + ", ".join(insecure)
                + ". Set each to a real, unique value."
            )
        # A known-public default admin password in production is a serious risk.
        # Not fatal at boot (it only governs seeding, and the live row may already
        # differ — making it fatal could take down a running prod whose env still
        # carries the default), so warn rather than refuse. The bootstrap itself
        # (seed.py) hard-refuses to create an admin with it in production. Rotate
        # via scripts/rotate_admin_password.py or POST /api/v1/auth/change-password
        # and set a unique SEED_ADMIN_PASSWORD.
        if self.seed_admin_password in _KNOWN_INSECURE_SEED_ADMIN_PASSWORDS:
            logging.getLogger("panditji.config").warning(
                "SEED_ADMIN_PASSWORD is a known-public default — rotate the admin "
                "password and set a unique SEED_ADMIN_PASSWORD."
            )
        # KYC files on a local/ephemeral filesystem are lost on every serverless
        # cold start. Production should store them in durable object storage.
        if self.storage_backend.lower() == "local":
            logging.getLogger("panditji.config").warning(
                "STORAGE_BACKEND=local in production — KYC uploads will not "
                "persist on an ephemeral/serverless filesystem. Set "
                "STORAGE_BACKEND=supabase with a private bucket."
            )
        if self.media_storage_backend.lower() == "local":
            logging.getLogger("panditji.config").warning(
                "MEDIA_STORAGE_BACKEND=local in production — uploaded service/"
                "category thumbnails will not persist on an ephemeral/serverless "
                "filesystem. Set MEDIA_STORAGE_BACKEND=supabase with a PUBLIC bucket."
            )
        # On-demand revalidation is what lets published content appear without a
        # redeploy. If it is unconfigured in production, edits only surface on the
        # slow time-based ISR fallback — the classic "my changes don't show up".
        if not self.frontend_revalidate_url:
            logging.getLogger("panditji.config").warning(
                "FRONTEND_REVALIDATE_URL is unset in production — published CMS "
                "changes will NOT appear on the public site until the time-based "
                "ISR window elapses. Point it at the deployed frontend's "
                "/api/revalidate and set a matching REVALIDATE_SECRET."
            )
        # ── Optional Phase-02 integration credentials (WARN only) ─────────────
        # A missing optional integration credential never blocks boot: each
        # feature is gated at its own call site and degrades to a clear
        # feature-disabled response. We only warn so a half-configured
        # integration is visible in the logs.
        integ_log = logging.getLogger("panditji.config")
        if self.payment_provider.strip().lower() == "razorpay":
            missing_rzp = [
                name
                for name, value in (
                    ("RAZORPAY_KEY_ID", self.razorpay_key_id),
                    ("RAZORPAY_KEY_SECRET", self.razorpay_key_secret),
                    ("RAZORPAY_WEBHOOK_SECRET", self.razorpay_webhook_secret),
                )
                if not value.strip()
            ]
            if missing_rzp:
                integ_log.warning(
                    "PAYMENT_PROVIDER=razorpay but %s unset — Razorpay order "
                    "creation and/or webhook verification will return a "
                    "feature-disabled error until these are set.",
                    ", ".join(missing_rzp),
                )
        if not self.google_maps_server_key.strip():
            integ_log.warning(
                "GOOGLE_MAPS_SERVER_KEY is unset — the geocoding/routing "
                "endpoints are disabled and will return a feature-disabled "
                "response (no straight-line fallback is served as a road route)."
            )
        if self.push_provider.strip().lower() not in ("none", "expo"):
            integ_log.warning(
                "PUSH_PROVIDER=%r is not recognised — push delivery will no-op. "
                "Use 'none' (in-app only) or 'expo'.",
                self.push_provider,
            )

        # Verbose error bodies (see app/core/errors.py) must never leak in prod.
        self.debug = False


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
