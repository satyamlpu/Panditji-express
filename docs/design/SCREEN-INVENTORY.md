# Screen Inventory — Phase 02 (grounded in code)

_All surfaces to be re-skinned on the design system + the net-new screens. Light/dark/system each._

## Customer app (`customer-app/src/app`, expo-router)
| Screen | File | Redesign | New? |
|---|---|---|---|
| Splash | `index.tsx` | yes | — |
| Login (phone→OTP) | `login.tsx` | yes | — |
| Tabs: Home / Bookings / Alerts / Profile | `(tabs)/_layout.tsx` | yes (real icons, BottomTabBar) | — |
| Home / discovery | `(tabs)/index.tsx` | yes (remove fake copy) | — |
| Bookings list | `(tabs)/bookings.tsx` | yes (BookingCard) | — |
| Notifications feed | `(tabs)/notifications.tsx` | yes (NotificationCard) | — |
| Profile | `(tabs)/profile.tsx` | yes (+ ThemeSelector) | — |
| Service discovery / detail | via home + `book/[slug]` | yes | — |
| Booking / checkout | `book/[slug].tsx` | yes (simplify, PriceBreakdown, real address) | — |
| Active booking + tracking | `booking/[id].tsx` | yes (**map** tracking, real pay) | — |
| Addresses | `addresses.tsx` | yes (**map picker**, geocode) | — |
| Support + ticket | `support.tsx`, `ticket/[id].tsx` | yes | — |
| Onboarding (intro) | — | — | NEW (optional) |
| Payment states (success/fail/retry/receipt) | — | — | NEW (Track D) |

## Partner app (`pandit-app/src/app`)
| Screen | File | Redesign | New? |
|---|---|---|---|
| Splash / Login | `index.tsx`, `login.tsx` | yes | — |
| Onboarding | `onboard.tsx` | yes | — |
| KYC verification + upload | `verification.tsx` | yes | — |
| Tabs: Home / My pujas / Earnings / Profile | `(tabs)/_layout.tsx` | yes | — |
| Dashboard (online toggle, incoming offer, active) | `(tabs)/index.tsx` | yes (**Rapido-style OfferCard**, server countdown, sound/haptics) | — |
| Jobs list | `(tabs)/jobs.tsx` | yes | — |
| Earnings | `(tabs)/earnings.tsx` | yes (real finance, not regex-parsed) | — |
| Profile | `(tabs)/profile.tsx` | yes (+ ThemeSelector, sound prefs) | — |
| Active job (navigate/arrive/start/complete) | `job/[id].tsx` | yes (**real GPS**, navigation, map) | — |
| Notifications / Support | `notifications.tsx`, `support.tsx`, `ticket/[id].tsx` | yes | — |
| Bank account / settlement setup | — | — | NEW (Track D/finance) |
| Service areas / availability schedule | partial (onboard radius) | — | enhance |

## Admin CRM (`frontend/src/app/admin`)
Redesign + dark mode: Control Center; Website module (dashboard, services, categories, locations, testimonials, faqs, pages, homepage, media, releases, seo, enquiries, staff, settings); App&CRM module (operations, analytics, **customers [build]**, partners/KYC, bookings+detail, finance, reviews, support). New: notification-log, global audit-log, map tracking, RBAC nav gating, table pagination/sorting, commission/earnings config.

## Website (`frontend/src/app/(site)`)
Polish: home (hero/services/how-it-works/trust/FAQ/CTA/app-promo), puja-services + detail, puja-categories, locations, book, how-it-works, about, testimonials, faqs, contact, download, legal (privacy/terms/refund). New: **partner-registration** page.
