# Play Store release notes, reviewer access, Data Safety & declarations

Companion to `store-listing-customer.md`, `store-listing-partner.md`,
`data-safety-customer.md`, `data-safety-partner.md`, `permissions-report.md`.
Covers the per-release text and the Play Console declaration content that the
owner pastes into the Console. Owner-only fields are marked **[OWNER]**.

---

## 1. Release notes (What's new) — first release v1.0.1

Play allows ~500 chars per language. Keep them benefit-led.

### Customer app — English
```
Welcome to Pandit Ji Express! Book verified pandits for pujas and ceremonies at home.
• Discover nearby pandits by service
• Transparent pricing and secure booking
• Track your pandit's live ETA on the way
• Manage bookings, addresses and notifications
• Available in English and हिंदी
Delete your account any time from Profile.
```

### Customer app — हिंदी (hi-IN)
```
पंडित जी एक्सप्रेस में आपका स्वागत है! घर पर पूजा और समारोह के लिए सत्यापित पंडित बुक करें।
• पास के पंडित सेवा अनुसार खोजें
• पारदर्शी मूल्य और सुरक्षित बुकिंग
• रास्ते में पंडित की लाइव ETA देखें
• बुकिंग, पते और सूचनाएँ प्रबंधित करें
• हिंदी और English में उपलब्ध
प्रोफ़ाइल से कभी भी अपना खाता हटाएँ।
```

### Partner app — English
```
Pandit Ji Express Partner — grow your practice. Receive nearby booking requests, accept the ones you want, and share your live location so customers see your ETA. Track earnings and manage availability. Background location is used only while you're on the way to an active booking, with an in-app notice first — turn it off any time. Delete your account from Profile.
```

### Partner app — हिंदी (hi-IN)
```
पंडित जी एक्सप्रेस पार्टनर — अपनी सेवा बढ़ाएँ। पास की बुकिंग पाएँ, मनचाही स्वीकारें, और लाइव लोकेशन साझा करें ताकि ग्राहक आपकी ETA देखें। कमाई देखें और उपलब्धता प्रबंधित करें। बैकग्राउंड लोकेशन केवल सक्रिय बुकिंग के रास्ते में, पहले इन-ऐप सूचना के साथ — कभी भी बंद करें। प्रोफ़ाइल से खाता हटाएँ।
```

---

## 2. App access for reviewers (Play Console → App content → App access)

Both apps are phone-OTP gated, so Google reviewers need working test
credentials. In production the OTP is **not** returned in the response, so a
reviewer cannot self-serve a code — provide one of:

- **[OWNER] Preferred:** a dedicated reviewer test phone number the owner
  controls, plus instructions: "Enter this number on the login screen, tap Send
  OTP, then contact <owner email> for the 6-digit code" — **or** wire a
  Play-reviewer-only fixed OTP for a single allow-listed number (backend change,
  not in this release; flag if Google requires self-serve access).
- **Alternatively**, request a review exemption by marking parts "All
  functionality is available without special access" only if a browsable guest
  mode exists — it does **not** here, so supply credentials.

Reviewer instructions text (paste into App access):
```
This app requires phone-number sign-in (OTP).
Customer test number: [OWNER FILL]
Partner test number:   [OWNER FILL]
On the login screen enter the number, tap "Send OTP", and use the code sent to
that number. For the Partner app, after sign-in open any assigned booking and
tap "Share location" to see the background-location disclosure and ETA sharing.
Contact: [OWNER FILL support email]
```

---

## 3. Data Safety form — delta from `data-safety-*.md`

The committed `data-safety-customer.md` / `data-safety-partner.md` worksheets
remain accurate **with one confirmed simplification**:

- **Microphone / audio:** NONE. The Partner app no longer declares or holds
  `RECORD_AUDIO` (expo-audio `recordAudioAndroid:false`, 2026-12-09). Ensure the
  Data Safety form does **not** list any audio/voice data collection. The temple
  bell / alert tones are local playback only.
- **Location (Partner):** collected; **shared** with the customer (live ETA)
  during an active booking; "collected" + "app functionality"; mark precise
  location; background collection = yes (booking-scoped). Not sold.
- **Location (Customer):** collected, foreground only, app functionality
  (nearby discovery + service address); not shared, not sold.
- **Account deletion:** both apps now offer in-app deletion **and** a web
  request form at `/account-deletion`. In Data Safety, set "Users can request
  that data be deleted" = yes, and provide the deletion URL
  `https://<site>/account-deletion` **[OWNER confirm final domain]**.

---

## 4. Background-location declaration (Partner app) — Console form content

Play Console → App content → Location permissions. Suggested answers:

- **Does your app access background location?** Yes.
- **Which feature uses it / why the foreground option is insufficient:**
  ```
  Pandits (service providers) share their live location with the customer so the
  customer sees an accurate, continuously updated ETA while the pandit travels to
  an active, accepted booking. The device is often in a pocket with the screen
  off during travel, so foreground-only access would stop updates and break the
  core live-ETA feature. Collection is strictly booking-scoped: the backend
  rejects any location ping outside an active booking (HTTP 409), and the pandit
  must tap an in-app "Allow location sharing" disclosure before the OS prompt.
  ```
- **Prominent disclosure:** Yes — in-app modal shown before the OS prompt
  (`BackgroundLocationDisclosure`), stating what/when/why/how-to-disable.
- **Video:** provide the demo in §5.
- **Minimisation:** background runs only while "Share location" is on for an
  active job; a persistent foreground-service notification is shown throughout;
  the pandit can stop any time or complete the job.

---

## 5. Demo video script (background-location justification, ~60–90s)

Record on a real Android device (screen recording). Suggested flow:

1. (0:00) Open the **Partner** app, sign in, land on the dashboard. Voiceover:
   "This is the Pandit Ji Express Partner app, used by priests to serve puja
   bookings."
2. (0:10) Open an accepted booking. Show the job screen with the customer's
   address and the "Share location" control.
3. (0:18) Tap **Share location**. The **prominent disclosure modal** appears —
   pause on it so the full text is readable (what is collected, that it runs in
   the background / screen-off, why, and how to turn it off). Voiceover reads the
   purpose line.
4. (0:30) Tap **Allow location sharing**, then **Allow all the time** on the OS
   prompt. Show the persistent "Sharing your live location" notification.
5. (0:42) Background the app / lock the screen; show (on a second device or the
   customer app) the live ETA updating as the pandit moves.
6. (0:55) Return, tap **Share location** off (or complete the job); show sharing
   stops and the notification clears. Voiceover: "Sharing is limited to an active
   booking and can be turned off at any time."
7. (1:05) Optionally show Profile → **Delete account** to demonstrate the
   data-deletion control.

Keep it unedited and real-device; Google rejects simulated or mocked flows.

---

## 6. Graphic assets status

| Asset | Spec | Status |
|---|---|---|
| App icon — Customer | 512×512 PNG | ✅ `assets/customer-icon-512.png` |
| App icon — Partner | 512×512 PNG | ✅ `assets/partner-icon-512.png` |
| Feature graphic — Customer | 1024×500 PNG | ✅ `assets/customer-feature-1024x500.png` |
| Feature graphic — Partner | 1024×500 PNG | ✅ `assets/partner-feature-1024x500.png` |
| Phone screenshots (2–8) | ≥320px, 16:9 or 9:16 | ⛔ **Not produced.** No Android device/emulator is available in this environment (iOS Simulator only), and screenshots must not be fabricated. **[OWNER]** capture on a real device/emulator from the installed build — see the demo flow in §5 for the screens to capture (discovery, booking, live ETA, profile/delete; Partner: offers, job + disclosure, earnings). |

Feature graphics are brand banners (no fabricated UI). Text/logo overlays, if
desired, can be added by the owner; the generated art intentionally leaves the
center and edges clear.
