# UI/UX Audit — Phase 02 (grounded)

_From the mobile (customer + pandit) and CRM/website code audits, 2026-12-01. Problems to fix in Tracks A–C, G._

## Mobile (customer-app + pandit-app)

| # | Problem | Evidence | Fix (track) |
|---|---|---|---|
| M1 | **No dark mode**; `userInterfaceStyle:"light"` + `StatusBar style="light"` locked | `app.json`, `_layout.tsx` | A |
| M2 | **No typography tokens** — `fontSize`/`fontWeight` literals scattered | all screens | A |
| M3 | **No theme provider** — `colors` is a static import | `theme.ts` | A |
| M4 | **Two diverging component libs** (customer vs pandit `ui.tsx` differ in variants/radius/status maps) | `*/components/ui.tsx` | A |
| M5 | **Emoji as the entire icon system** (🏠📿🔔💰🙏) — inconsistent, not themeable | tab bars/headers | A |
| M6 | **Heavy inline styling** (pandit `ui.tsx` 100% inline; dense inline on `index.tsx`=37, `booking/[id]`=34, `book/[slug]`=31) | per audit | A/B/C |
| M7 | **Fake/demo data surfaced** — "Pandit in 15 min", Kanpur-only coords, demo address, cosmetic coupon | `index.tsx`, `book/[slug].tsx`, `addresses.tsx` | B |
| M8 | **Simulated tracking/pay** — fake interpolation + `/payments/mock` | `job/[id].tsx`, `booking/[id].tsx` | D/E |
| M9 | **Copy not localized** despite i18n scaffold (hardcoded English) | most screens | B/C |
| M10 | **Polling-based everything** (3–5s intervals) — battery/data heavy, janky | per audit | F |
| M11 | No skeletons / empty-vs-error nuance; no pull-to-refresh | — | A/B/C |
| M12 | `app.json` missing permissions + `expo-image-picker` plugin (pandit uses it, unlisted) | `app.json` | I |

## Admin CRM (frontend)

| # | Problem | Evidence | Fix (track) |
|---|---|---|---|
| C1 | **No dark mode** (no `darkMode` in tailwind, no `dark:` variants) | `tailwind.config.ts` | G |
| C2 | **Customers module is a stub** despite being surfaced in nav | `marketplace/customers/page.tsx` | G |
| C3 | **No role-based UI gating** — any signed-in admin sees all modules (backend 403s only) | `config/admin-nav.ts`, `Me.role` unused | G |
| C4 | **Tracking = coordinates, no map** | `bookings/[id]/page.tsx` | E/G |
| C5 | **No notification-log / global-audit** views (per-booking events only) | — | G |
| C6 | Marketplace **tables lack pagination/sorting** (unbounded arrays) | `kit.tsx` DataTable | G |
| C7 | Commission/earnings **display-only** (no config/report UI) | `finance/page.tsx` | G |
| C8 | Minor token leak `text-[#7a5a00]` (×6) despite existing `--admin-cta-ink` | `badge.tsx`, `kit.tsx` | G |

## Website (frontend `(site)`)

| # | Problem | Fix |
|---|---|---|
| W1 | **No partner-registration page** (onboarding app-only) | G |
| W2 | Theme support (optional) + polish of hero/cards/download/legal | G |
| W3 | Keep: SSR+revalidate, SEO/JSON-LD, sitemap/robots, no fake testimonials (already clean) | — |

**Strengths to preserve:** token-based colors (minimal raw hex), BFF auth w/ silent refresh, admin shell + `kit.tsx`, SSR+SEO discipline, honest data (no fabricated ratings/testimonials), 4/8 spacing, focus-visible + reduced-motion on web.
