# Design System — Panditji Express (Phase 02)

_Premium Indian spiritual-marketplace identity. Clean, trustworthy, commercially mature. Rapido/Uber booking clarity + Apple-grade restraint + authentic spiritual warmth. Light default; dark + system supported. Avoid: excessive darkness, generic templates, random gradients, heavy glassmorphism, oversized cards, clutter, poor contrast._

> **Status (origin/main): the mobile design system is already implemented** in `*/src/design/` (shared byte-identically across both apps): 3-layer tokens (`tokens.ts`), `ThemeProvider` (`theme.tsx`), a real icon set (`icons.tsx`, not emoji), haptics, reduced-motion, status-bar control, and a full component library (`components/`). The official brand is **Kumkum Crimson + Agni Saffron + Swarna Gold on Parchment Ivory** — the amber palette the Phase-02 brief proposed is **superseded by this existing brand**. Track A's remaining work was the user-facing **Light/Dark/System preference** (persisted, instant) + `ThemeSelector` — now added. The CRM (`frontend/`) still needs a dark theme (net-new).

## 1. Token architecture (3 layers)

```
primitive (raw palette)  →  semantic (role: bg/surface/ink/brand/...)  →  component (button/card/...)
```
All screens/components consume **semantic** tokens. **No hardcoded screen colors.** Mobile: a shared `src/theme/` module (tokens + `ThemeProvider` + `useTheme()`), replacing static `colors` import in both apps. CRM: CSS variables in `globals.css` extended with a `[data-theme=dark]` block (the token layout already exists; dark is net-new).

## 2. Color — proposed (validate against official brand before finalizing)

**Light**
| Role | Hex |
|---|---|
| Primary | `#D97706` |
| Primary action | `#B45309` |
| Background | `#FAF9F6` |
| Surface | `#FFFFFF` |
| Secondary surface | `#F4F2ED` |
| Primary text | `#18181B` |
| Secondary text | `#62626B` |
| Border | `#E4E4E7` |
| Success / Warning / Error | `#15803D` / `#B45309` / `#DC2626` |

**Dark**
| Role | Hex |
|---|---|
| Primary | `#F59E0B` |
| Background | `#101114` |
| Surface | `#1C1E23` |
| Elevated surface | `#25272D` |
| Primary text | `#F4F4F5` |
| Secondary text | `#A1A1AA` |
| Border | `#30323A` |
| Success / Warning / Error | `#4ADE80` / `#FBBF24` / `#F87171` |

Every text-on-surface pair must pass **WCAG AA** (≥4.5:1 body, ≥3:1 large/UI). Validate with a contrast check in Track A; adjust tokens, not per-screen overrides. Reconcile with the existing brand palette in `frontend/src/app/globals.css` (kumkum/saffron/swarna/ivory/charcoal) so web + apps read as one system.

## 3. Typography
- **Inter** (English) + **Noto Sans Devanagari** (Hindi) — both apps + web. Replace the scattered inline `fontSize`/`fontWeight` literals with semantic text styles.
- Scale (semantic): `display` / `h1` / `h2` / `h3` / `title` / `body` / `bodySm` / `label` / `caption`, each `{size, lineHeight, weight}`. Responsive + font-scaling aware. AA contrast.

## 4. Spacing / radius / shadow / motion
- **Spacing**: 4px base (`space(n)=n*4`) — the apps already have this; keep.
- **Radius**: `sm 10 / md 16 / lg 22 / xl 28 / pill 999` (existing mobile scale; align CRM `radius-card/pill`).
- **Shadow/elevation**: subtle, 3 levels; no heavy drop shadows.
- **Motion**: durations `fast 120 / base 200 / slow 320`ms; purposeful only; honor `prefers-reduced-motion`.
- **Icon sizes**: `sm 16 / md 20 / lg 24 / xl 32`. **Replace emoji icon system** with a real icon set (lucide / phosphor) — themeable, cross-platform.

## 5. Component library (consolidate the two diverging mobile `ui.tsx` → one shared set)

Primitives: `AppText` (NEW — typography primitive), `AppButton` (primary/action/outline/danger/ghost), `IconButton`, `AppInput`, `PhoneInput`, `OTPInput`, `AppCard`, `ServiceCard`, `PartnerCard`, `BookingCard`, `OfferCard`, `StatusBadge`, `AppHeader` (shared across apps), `BottomTabBar`, `BottomSheet`, `AppDialog`, `SearchBar`, `FilterChips`, `PriceBreakdown`, `RatingDisplay`, `Timeline`, `ProgressIndicator`, `SkeletonLoader`, `EmptyState`, `ErrorState`, `AppToast`, `MapMarker`, `BookingAlert`, `ThemeSelector`, `NotificationCard`.

**Reuse** existing: `Button`→`AppButton`, `Field`→`AppInput`, `Card`→`AppCard`, `StatusPill`→`StatusBadge`, `PujaCard`→`ServiceCard`, `SearchBar`, `GreenHeader`→`AppHeader`, `Chip`→`FilterChips`, `Loading`→`SkeletonLoader`, `Empty`→`EmptyState`. **Build new**: `AppText`, `PartnerCard`, `BookingCard`, `OfferCard`, `BottomSheet`, `PriceBreakdown`, `Timeline`, `MapMarker`, `BookingAlert`, `ThemeSelector`, `NotificationCard`.

## 6. Layout & a11y
4/8px spacing · consistent card radius · consistent buttons · safe-area · keyboard-aware forms · **≥48dp touch targets** · responsive · accessible navigation · reduced-motion · focus-visible rings (web).

## 7. Theme behavior
Light / Dark / **System**. New-user default **Light**. Persist locally (AsyncStorage mobile / `localStorage` web, with try/catch). Switch applies **immediately, no restart** (dynamic `StatusBar`, dynamic map style). No hardcoded `userInterfaceStyle:"light"` lock.
