# Environment & Configuration Reference

Every service reads config from the environment (`.env` locally; dashboard env in
prod). The checked-in `.env.example` files are the authoritative, placeholder-only
templates — copy each to `.env`. **Never commit real secrets.**

| Service | Template | Loader |
|---|---|---|
| Backend (FastAPI) | [`backend/.env.example`](../../backend/.env.example) | `app/core/config.py` → `Settings` (pydantic-settings) |
| Frontend (Next.js) | [`frontend/.env.example`](../../frontend/.env.example) | `process.env` (server-side) |
| Customer app (Expo) | [`customer-app/.env.example`](../../customer-app/.env.example) | `EXPO_PUBLIC_*` inlined at build |
| Partner app (Expo) | [`pandit-app/.env.example`](../../pandit-app/.env.example) | `EXPO_PUBLIC_*` inlined at build |

## Backend — production boot-time validation

`Settings.validate_runtime()` runs at startup and enforces a safe production
config. In `APP_ENV=production`:

**Refuses to boot** (fatal) while any of these is still its public default:
- `JWT_SECRET` (= `change-me-in-production`) — JWT forgery risk.
- `PAYMENT_WEBHOOK_SECRET` (= `dev-mock-payment-secret`) — payment-webhook forgery.
- `REVALIDATE_SECRET` (= `change-me-revalidate-secret`) — cache-poisoning risk.

**Warns loudly** (not fatal) when:
- `SEED_ADMIN_PASSWORD` is the public default → rotate the admin password.
- `STORAGE_BACKEND=local` → KYC uploads will not survive a serverless cold start; use `supabase`.
- `MEDIA_STORAGE_BACKEND=local` → uploaded thumbnails will not persist; use `supabase`.
- `FRONTEND_REVALIDATE_URL` is unset → published CMS edits won't appear until the slow ISR window.

Also forces `DEBUG=false` in production so verbose error bodies never leak.

**Takeaway:** a production deploy must set, at minimum, real `JWT_SECRET`,
`PAYMENT_WEBHOOK_SECRET`, `REVALIDATE_SECRET` (matching the frontend), a Postgres
`DATABASE_URL`, `CORS_ORIGINS`, and `SITE_URL`. Everything else is feature-gated and
dormant until configured.

## Frontend

- `BACKEND_URL` — server-side only; the FastAPI origin the BFF proxies to. **Never**
  exposed to the browser.
- `NEXT_PUBLIC_SITE_URL` — public base URL for canonicals/sitemap/OG.
- `REVALIDATE_SECRET` — must equal the backend's, so only the backend can trigger a
  public re-render.

## Mobile apps (Expo)

- `EXPO_PUBLIC_*` values are **inlined into the JS bundle at build time** — they must
  **not** contain secrets. Only public config belongs here.
- `EXPO_PUBLIC_API_BASE` — backend origin; unset defaults to `http://localhost:8099`
  (`http://10.0.2.2:8099` on the Android emulator). Staging/prod builds set it per EAS
  profile (e.g. `https://panditji-express2.vercel.app`).
- `EXPO_PUBLIC_SENTRY_DSN` — a DSN is a public identifier, not a secret. Source-map
  upload on EAS builds additionally needs `SENTRY_AUTH_TOKEN` as an **EAS env var**
  (not in the repo).

## Where secrets actually live (not in the repo)

| Secret | Home |
|---|---|
| Backend prod secrets (`DATABASE_URL`, `JWT_SECRET`, …) | Vercel project env / Render dashboard (see `render.yaml`) |
| `DATABASE_URL` for scheduled backups | GitHub Actions repo secret |
| EAS build secrets (`SENTRY_AUTH_TOKEN`, keystores) | EAS / Expo project env |
| Supabase DB password, service-role key | Supabase dashboard |

## Related
- [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`DEPLOYMENT.md`](DEPLOYMENT.md) · [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md)
- Migration connection facts: [`../production/PROD-MIGRATION-HISTORY.md`](../production/PROD-MIGRATION-HISTORY.md)
