# Play Store graphic assets

Google Play Console requires these graphics per app (store listing):

| Asset | Spec | Status |
|---|---|---|
| Hi-res app icon | 512×512 PNG (32-bit, with alpha) | **Generated** — `assets/customer-icon-512.png`, `assets/partner-icon-512.png` (downsized from each app's 1024×1024 `assets/icon.png`). |
| Feature graphic | 1024×500 PNG/JPG | **BLOCKED (design)** — requires brand artwork. Not auto-generated here; see below. |
| Phone screenshots | 2–8 per app, 16:9 or 9:16, min 320px, PNG/JPG | **BLOCKED (device/design)** — must be real captures of the running app on a device/emulator; see below. |
| 7-inch & 10-inch tablet screenshots | optional | Optional; skip unless tablet support is advertised. |

## Flags / owner decisions

- **Both apps currently ship the identical app icon** (`customer-app/assets/icon.png` and
  `pandit-app/assets/icon.png` are byte-identical, md5 `6d601ded…`). The generated 512 icons are
  therefore also identical. For Play, customer and partner should have **visually distinguishable
  icons** so users don't confuse the two listings. Owner to provide a differentiated partner icon.

## Feature graphic (1024×500) — how to produce

Not generated automatically because it needs brand artwork and copy decisions. Options:
1. Design in the project's design tooling using the app's orange/saffron brand colour and logo.
2. A minimal compliant version: brand background + logo + tagline ("Book verified pandits for
   pujas at home" / partner: "Receive puja bookings. Grow your practice.").

## Screenshots — how to produce (must be real, not mocked)

Per the brief, physical-device/running-app evidence must be genuine. Capture after installing the
build on a device or Android emulator:
- Customer: home/puja categories, a service detail, booking flow, live pandit tracking, profile.
- Partner: incoming booking request, accept + navigate, live-location sharing (with the consent
  dialog visible), availability, verification/KYC.
Frame at 1080×1920 (9:16). Do not stage fake data that misrepresents the product.

> This repo environment has the iOS Simulator only; there is no configured Android emulator or
> physical device here, so screenshots are an owner/QA step. The compatibility and Data-Safety
> audits in this folder do not depend on them.
