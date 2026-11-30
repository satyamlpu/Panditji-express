-- ============================================================================
-- Pandit Ji Express — PRODUCTION migration  c3e6a9f1d4b7 -> de1035e6959b
-- *** AS-EXECUTED, DRIFT-SAFE VARIANT ***   (ran on prod 2026-11-29)
-- ============================================================================
--
-- THIS IS THE VARIANT THAT WAS ACTUALLY RUN ON PRODUCTION on 2026-11-29.
-- The strict, generated form is the sibling file
--   docs/production/PROD-MIGRATE-c3e6a9f1d4b7-to-de1035e6959b.sql
-- (byte-equivalent to `alembic upgrade c3e6a9f1d4b7:head --sql`). This file is
-- the same migration with FOUR deliberate, documented deviations made to survive
-- (a) schema DRIFT already present on prod and (b) the Supabase connection pooler.
-- See docs/production/PROD-MIGRATION-HISTORY.md for the full narrative.
--
-- WHY THIS VARIANT EXISTS — the four deviations from the strict file:
--
--   1. POOLER TIMEOUTS. Immediately after BEGIN we set a short lock_timeout and a
--      bounded statement_timeout. The Supabase pooler terminates long-running or
--      long-blocked statements; capping both makes the migration fail fast and
--      roll back cleanly rather than hang and get killed mid-way.
--
--   2. IDEMPOTENT d4f7b1a9c2e8 (CMS media) BLOCK. The CMS-media objects
--      (media_asset, content_revision, service/category thumbnail columns +
--      service.title_hi, their indexes and FKs) had ALREADY been created on prod
--      OUT-OF-BAND before this migration. The strict CREATE/ALTER/ADD statements
--      would error ("already exists"). So ONLY this block is made idempotent
--      (CREATE TABLE/INDEX IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, FKs guarded by
--      a pg_constraint existence check). EVERY OTHER BLOCK STAYS STRICT — if any
--      other object unexpectedly pre-exists, this migration SHOULD fail and roll
--      back, because that would mean unknown drift we must investigate.
--
--   3. RLS AS 36 INDIVIDUAL STATEMENTS. The strict file enables RLS inside one
--      DO $$ ... LOOP $$ block (a single statement). Under the Supabase pooler
--      that single long statement gets killed. So the loop is UNROLLED into 36
--      explicit `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` statements — one per
--      application table — each a short statement the pooler will not kill.
--      (The Data-API REVOKE stays in a small, fast guarded DO block.)
--
--   4. HARDENED SELF-ABORT GUARD. Proceed only if alembic_version holds EXACTLY
--      ONE row AND that row = c3e6a9f1d4b7. A missing row, extra rows, or a
--      different version RAISES and rolls the whole transaction back. (This guard
--      is identical to the hardened strict file; preserved here verbatim.)
--
-- RUN ONCE, from c3e6a9f1d4b7 ONLY. Fully transactional (BEGIN/COMMIT): any
-- failure — including the guard — rolls everything back, so a wrong/duplicate run
-- changes nothing. Run on the SESSION pooler (port 5432), NOT the :6543
-- transaction pooler. Prod is PostgreSQL 17.11; use a v17 client.
-- Equivalent end state to: cd backend && DATABASE_URL=<prod session pooler> alembic upgrade head
-- Final head after COMMIT: de1035e6959b.
-- ============================================================================

BEGIN;

-- Deviation 1 — pooler-safe timeouts (fail fast instead of being killed).
SET lock_timeout = '5s';
SET statement_timeout = '180s';

-- Deviation 4 — hardened self-abort guard: EXACTLY ONE row, equal to c3e6a9f1d4b7.
DO $$
DECLARE n integer; cur text;
BEGIN
  SELECT count(*) INTO n FROM alembic_version;
  IF n <> 1 THEN
    RAISE EXCEPTION 'ABORT: alembic_version has % row(s), expected exactly 1 (= c3e6a9f1d4b7). No changes applied.', n;
  END IF;
  SELECT version_num INTO cur FROM alembic_version;
  IF cur IS DISTINCT FROM 'c3e6a9f1d4b7' THEN
    RAISE EXCEPTION 'ABORT: alembic_version is %, expected c3e6a9f1d4b7. No changes applied.', cur;
  END IF;
END $$;

-- Running upgrade c3e6a9f1d4b7 -> e1a2b3c4d5f6   [STRICT]

ALTER TABLE mp_verification_document ADD COLUMN note TEXT;

ALTER TABLE mp_verification_document ADD COLUMN content_type VARCHAR;

ALTER TABLE mp_verification_document ADD COLUMN size_bytes INTEGER;

UPDATE alembic_version SET version_num='e1a2b3c4d5f6' WHERE alembic_version.version_num = 'c3e6a9f1d4b7';

-- Running upgrade e1a2b3c4d5f6 -> f2b3c4d5e6a7   [STRICT]

CREATE TABLE app_release (
    id UUID NOT NULL,
    app_type VARCHAR NOT NULL,
    platform VARCHAR NOT NULL,
    channel VARCHAR DEFAULT 'beta' NOT NULL,
    version VARCHAR NOT NULL,
    build_number INTEGER,
    download_url VARCHAR,
    checksum_sha256 VARCHAR,
    release_notes TEXT,
    min_supported_version VARCHAR,
    is_active BOOLEAN DEFAULT false NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id)
);

CREATE INDEX ix_app_release_app_type ON app_release (app_type);

UPDATE alembic_version SET version_num='f2b3c4d5e6a7' WHERE alembic_version.version_num = 'e1a2b3c4d5f6';

-- Running upgrade f2b3c4d5e6a7 -> a7c8d9e0f1b2   [STRICT — CHECK widened (superset), no data change]

ALTER TABLE mp_pandit DROP CONSTRAINT ck_pandit_status;

ALTER TABLE mp_pandit ADD CONSTRAINT ck_pandit_status CHECK (status IN ('draft', 'submitted', 'under_review', 'action_required', 'interview_scheduled', 'interview_completed', 'approved', 'rejected', 'suspended', 'reverification_required'));

UPDATE alembic_version SET version_num='a7c8d9e0f1b2' WHERE alembic_version.version_num = 'f2b3c4d5e6a7';

-- Running upgrade a7c8d9e0f1b2 -> b8d0e1f2a3c4   [STRICT]

ALTER TABLE mp_booking ADD COLUMN preferred_pandit_id UUID;

ALTER TABLE mp_booking ADD CONSTRAINT fk_booking_preferred_pandit FOREIGN KEY(preferred_pandit_id) REFERENCES mp_pandit (id) ON DELETE SET NULL;

UPDATE alembic_version SET version_num='b8d0e1f2a3c4' WHERE alembic_version.version_num = 'a7c8d9e0f1b2';

-- Running upgrade b8d0e1f2a3c4 -> c4d1e2f3a5b6   [STRICT — no-op revision, media_asset now owned by d4f7b1a9c2e8]

UPDATE alembic_version SET version_num='c4d1e2f3a5b6' WHERE alembic_version.version_num = 'b8d0e1f2a3c4';

-- Running upgrade c4d1e2f3a5b6 -> d5e2f3a4b6c7   [STRICT]

ALTER TABLE mp_pandit ADD COLUMN experience_years INTEGER;

ALTER TABLE mp_pandit ADD COLUMN specialisation VARCHAR;

UPDATE alembic_version SET version_num='d5e2f3a4b6c7' WHERE alembic_version.version_num = 'c4d1e2f3a5b6';

-- ============================================================================
-- Running upgrade e1a2b3c4d5f6 -> d4f7b1a9c2e8   *** DEVIATION 2: IDEMPOTENT ***
-- These CMS-media objects ALREADY EXISTED on prod (created out-of-band). Every
-- statement in THIS block is guarded so re-application is a no-op. The alembic
-- bookkeeping INSERT at the end stays strict (it only tracks the revision).
-- ============================================================================

CREATE TABLE IF NOT EXISTS media_asset (
    id UUID NOT NULL,
    storage_backend VARCHAR DEFAULT 'local' NOT NULL,
    storage_key VARCHAR NOT NULL,
    original_key VARCHAR,
    thumb_key VARCHAR,
    url VARCHAR NOT NULL,
    thumb_url VARCHAR,
    filename VARCHAR NOT NULL,
    content_type VARCHAR NOT NULL,
    byte_size INTEGER DEFAULT '0' NOT NULL,
    width INTEGER,
    height INTEGER,
    alt_text TEXT,
    created_by UUID,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS content_revision (
    id UUID NOT NULL,
    entity_type VARCHAR NOT NULL,
    entity_id VARCHAR NOT NULL,
    version INTEGER DEFAULT '1' NOT NULL,
    action VARCHAR NOT NULL,
    snapshot JSON,
    actor_id UUID,
    actor_email VARCHAR,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_content_revision_entity_type ON content_revision (entity_type);

CREATE INDEX IF NOT EXISTS ix_content_revision_entity_id ON content_revision (entity_id);

ALTER TABLE service ADD COLUMN IF NOT EXISTS title_hi VARCHAR;

ALTER TABLE service ADD COLUMN IF NOT EXISTS thumbnail_media_id UUID;

ALTER TABLE service ADD COLUMN IF NOT EXISTS thumbnail_url VARCHAR;

ALTER TABLE service ADD COLUMN IF NOT EXISTS thumbnail_alt VARCHAR;

CREATE INDEX IF NOT EXISTS ix_service_thumbnail_media_id ON service (thumbnail_media_id);

ALTER TABLE category ADD COLUMN IF NOT EXISTS thumbnail_media_id UUID;

ALTER TABLE category ADD COLUMN IF NOT EXISTS thumbnail_url VARCHAR;

ALTER TABLE category ADD COLUMN IF NOT EXISTS thumbnail_alt VARCHAR;

CREATE INDEX IF NOT EXISTS ix_category_thumbnail_media_id ON category (thumbnail_media_id);

-- FKs have no "IF NOT EXISTS" — guard on pg_constraint by name.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_service_thumbnail_media') THEN
    ALTER TABLE service ADD CONSTRAINT fk_service_thumbnail_media
      FOREIGN KEY (thumbnail_media_id) REFERENCES media_asset (id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_category_thumbnail_media') THEN
    ALTER TABLE category ADD CONSTRAINT fk_category_thumbnail_media
      FOREIGN KEY (thumbnail_media_id) REFERENCES media_asset (id) ON DELETE SET NULL;
  END IF;
END $$;

INSERT INTO alembic_version (version_num) VALUES ('d4f7b1a9c2e8');

-- Running upgrade d4f7b1a9c2e8 -> f1a2b3c4d5e6   [STRICT]

CREATE TABLE mp_service_area (
    name VARCHAR NOT NULL,
    city VARCHAR,
    center_lat FLOAT NOT NULL,
    center_lng FLOAT NOT NULL,
    radius_km FLOAT NOT NULL,
    pincodes JSON,
    active BOOLEAN NOT NULL,
    notes TEXT,
    id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_service_area_radius_pos CHECK (radius_km > 0)
);

CREATE INDEX ix_mp_service_area_active ON mp_service_area (active);

UPDATE alembic_version SET version_num='f1a2b3c4d5e6' WHERE alembic_version.version_num = 'd4f7b1a9c2e8';

-- Running upgrade c3e6a9f1d4b7 -> d4f7a2b8c1e9   [STRICT — push-token registry]

CREATE TABLE mp_push_token (
    token VARCHAR NOT NULL,
    principal_kind VARCHAR NOT NULL,
    principal_id UUID NOT NULL,
    platform VARCHAR NOT NULL,
    id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_mp_push_token_token ON mp_push_token (token);

CREATE INDEX ix_mp_push_token_principal_id ON mp_push_token (principal_id);

INSERT INTO alembic_version (version_num) VALUES ('d4f7a2b8c1e9');

-- Running upgrade d4f7a2b8c1e9, e1a2b3c4d5f6 -> 4a2a7c68abb5   [STRICT — merge bookkeeping]

UPDATE alembic_version SET version_num='4a2a7c68abb5' WHERE alembic_version.version_num = 'd4f7a2b8c1e9';

-- Running upgrade 4a2a7c68abb5, d5e2f3a4b6c7 -> 54a335ac54d9   [STRICT — merge bookkeeping]

DELETE FROM alembic_version WHERE alembic_version.version_num = '4a2a7c68abb5';

UPDATE alembic_version SET version_num='54a335ac54d9' WHERE alembic_version.version_num = 'd5e2f3a4b6c7';

-- ============================================================================
-- Running upgrade 54a335ac54d9, d4f7b1a9c2e8 -> e7a1b2c3d4f5
--   Data-API lockdown + RLS.  *** DEVIATION 3: RLS unrolled to 36 statements ***
-- ============================================================================

-- Data-API (PostgREST) REVOKE — fast, kept as a small guarded DO block.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE USAGE ON SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE USAGE ON SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM authenticated';
  END IF;
END $$;

-- Defense-in-depth: enable RLS on every application table (owner `postgres`
-- bypasses, so the backend is unaffected). Unrolled from the strict DO-loop into
-- 36 individual statements so no single statement is long enough for the Supabase
-- pooler to kill. Excludes spatial_ref_sys (PostGIS) and alembic_version, exactly
-- as the strict loop's WHERE clause did. ENABLE RLS is idempotent.
ALTER TABLE public.admin_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_enquiry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faq ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_section ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_asset ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_booking ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_booking_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_customer ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_customer_address ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_dispatch_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_ledger_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_otp_code ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_pandit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_pandit_capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_payout ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_push_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_refund ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_service_area ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_support_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_ticket_message ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_verification_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redirect ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_location ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.testimonial ENABLE ROW LEVEL SECURITY;
-- (36 tables total — the complete application schema at this head.)

UPDATE alembic_version SET version_num='e7a1b2c3d4f5' WHERE alembic_version.version_num = '54a335ac54d9';

-- Running upgrade e7a1b2c3d4f5, f1a2b3c4d5e6 -> de1035e6959b   [STRICT — final merge bookkeeping]

DELETE FROM alembic_version WHERE alembic_version.version_num = 'e7a1b2c3d4f5';

UPDATE alembic_version SET version_num='de1035e6959b' WHERE alembic_version.version_num = 'f1a2b3c4d5e6';

COMMIT;

-- After COMMIT, verify:
--   SELECT version_num FROM alembic_version;        -- expect exactly: de1035e6959b
--   SELECT count(*) FROM pg_tables WHERE schemaname='public' AND rowsecurity;  -- expect 36
