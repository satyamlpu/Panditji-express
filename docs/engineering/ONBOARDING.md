# Developer Onboarding — Pandit Ji Express

Get the whole stack running locally. Defaults use SQLite + mock providers, so **no
external accounts are needed** for day-to-day dev.

## 0. Prerequisites
- **Python 3.12+** (prod/CI run 3.14; the backend requirements pin cp314 wheels so no
  source build is needed). **Node 20**. Git. Optional: a local PostgreSQL 16/17 to
  mirror prod.
- Clone the repo. Work on a branch off `main`; never commit to `main` directly.

## 1. Backend → http://localhost:8099
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # SQLite + mock providers out of the box
alembic upgrade head            # build the schema (single head de1035e6959b)
python seed.py                  # admin + placeholder content
python seed_marketplace.py      # marketplace sample data (services, a seeded pandit)
uvicorn app.main:app --port 8099 --reload
```
- Swagger: http://localhost:8099/docs · health: `/health`, `/health/db`.
- Tests: `pytest` · Lint: `ruff check app/ tests/`.
- Port 8099 avoids clashing with the FlowDesk foundation (8077). Keep it.

## 2. Frontend → http://localhost:3000
```bash
cd frontend
npm ci
cp .env.example .env            # BACKEND_URL=http://localhost:8099
npm run dev                     # or: npm run build && npm run start
```
- Lint: `npm run lint` · Types: `npm run typecheck` · Build: `npm run build`.
- Admin login at `/admin/login` with the seeded admin
  (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from `backend/.env`).

## 3. Mobile apps (Expo) → Expo Go / web / emulator
```bash
cd customer-app        # or pandit-app
npm ci
cp .env.example .env
npx expo start         # press w for web, a for Android emulator, or scan in Expo Go
```
- Default API base is `http://localhost:8099` (`http://10.0.2.2:8099` on the Android
  emulator). Set `EXPO_PUBLIC_API_BASE` to point elsewhere.
- Types: `npx tsc --noEmit` · Lint: `npm run lint` (`expo lint`).
- The CORS allow-list in `backend/.env` must include the app's dev origin
  (`CORS_ORIGINS`). For a web preview on a non-default port, add that origin.
- The design system is **duplicated** across both apps — see
  [`DEPLOYMENT.md`](DEPLOYMENT.md) §4 for how to keep the copies in sync.

## 4. Local marketplace logins (from seed)
- Customer OTP login: the code is returned in the API response while
  `SMS_PROVIDER=none` (dev). Seeded customer phone: `+919999900000`.
- Seeded approved pandit: `+919000000001`.
- (Phones/codes are dev conveniences; prod uses MSG91 DLT.)

## 5. Database notes
- Dev DB is SQLite (`backend/panditji.db`). To reset: delete it, then
  `alembic upgrade head && python seed.py && python seed_marketplace.py`.
- To mirror prod, point `DATABASE_URL` at a local Postgres and re-run the migrations
  (portable column types — no code changes).
- **Known issue:** a shared dev DB on :8099 may be in an inconsistent migration state
  (booking-create 500s on a missing column) — fix with a fresh migrate+reseed. This is
  blocker **B-6** in [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md).

## 6. Where to look next
- **What's in flight / merge order:** [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md)
- **How it's built:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Config/secrets:** [`ENVIRONMENT.md`](ENVIRONMENT.md)
- **Deploy / mobile builds:** [`DEPLOYMENT.md`](DEPLOYMENT.md)
- **When something breaks:** [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md)
- **Prod DB:** [`../production/`](../production/)

## 7. House rules
Clean Architecture · SOLID · DRY · KISS · YAGNI. Additive, migrate-first DB changes;
keep a single Alembic head. No new paid infra (Supabase Free + Vercel). Never commit
secrets (placeholders only in `.env.example`). Never force-push `main`; never self-merge
or deploy your own PR.
