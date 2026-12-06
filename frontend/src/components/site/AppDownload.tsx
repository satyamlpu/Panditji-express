import QRCode from "qrcode";
import { Smartphone, Apple, Download, FlaskConical } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import type { AppReleasePublic } from "@/lib/serverApi";

export type AppType = "customer" | "partner";
export type Platform = "android" | "ios";

/** Pre-launch flag: these are beta / testing builds, not a public GA launch.
 *  While true, the download cards carry a clear "Beta — testing version" label.
 *  Flip to `false` at commercial launch (single-line change); the APK links
 *  themselves are always CRM-driven and are unaffected by this flag. */
export const DOWNLOAD_BETA = true;

/** Clear, prominent "this is a test build" banner shown on each app card. */
function BetaBanner() {
  return (
    <div
      className="mt-3 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
      role="note"
    >
      <FlaskConical size={14} className="shrink-0" />
      <span>
        Beta — testing version. These are pre-launch builds for early testing and
        may change before the public launch.
      </span>
    </div>
  );
}

/** Small inline "BETA" pill shown beside a testing build's version line. */
function BetaPill() {
  return (
    <span className="ml-1 inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
      Beta
    </span>
  );
}

/** Server-side QR SVG for a (trusted, server-known) download URL. Returns null
 *  if generation fails, so a bad URL never breaks the page. */
export async function qrSvg(url: string): Promise<string | null> {
  try {
    return await QRCode.toString(url, {
      type: "svg",
      margin: 0,
      width: 104,
      color: { dark: "#1f2937", light: "#ffffff" },
    });
  } catch {
    return null;
  }
}

/** The platform's official store listing URL on a release row, if any. */
export function storeUrl(r: AppReleasePublic, platform: Platform): string | null {
  return (platform === "android" ? r.play_store_url : r.app_store_url) ?? null;
}

/** Label for the official store link. */
export function storeLabel(platform: Platform): string {
  return platform === "android" ? "Get it on Google Play" : "Download on the App Store";
}

/** Live, verified builds for an (app, platform) that actually have SOME real
 *  target — a direct download (Android APK) or an official store listing;
 *  production before beta, newest-known first. A build with no usable link is
 *  intentionally excluded (the UI then shows an honest "coming soon"), and iOS
 *  never exposes a sideload binary — only its App Store listing. */
export function pick(
  releases: AppReleasePublic[],
  app: AppType,
  platform: Platform,
): AppReleasePublic[] {
  return releases
    .filter((r) => {
      if (r.app_type !== app || r.platform !== platform) return false;
      const hasApk = platform === "android" && !!r.download_url;
      return hasApk || !!storeUrl(r, platform);
    })
    .sort((a, b) => (a.channel < b.channel ? 1 : -1));
}

function formatSize(bytes?: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Deterministic date from the ISO date part. Parsed from the string's own
 *  Y-M-D rather than via `new Date()`, because the backend serialises a naive
 *  timestamp (no offset) and `new Date(naive)` is read as *local* time — that
 *  shifts the displayed day in any non-UTC zone and breaks SSR/client parity. */
function formatDate(iso?: string | null): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return null;
  return `${Number(m[3])} ${month} ${m[1]}`;
}

export async function PlatformBlock({
  releases,
  app,
  platform,
}: {
  releases: AppReleasePublic[];
  app: AppType;
  platform: Platform;
}) {
  const options = pick(releases, app, platform);
  const Icon = platform === "android" ? Smartphone : Apple;
  const name = platform === "android" ? "Android" : "iOS";
  // QR only points at a direct APK (Android sideload); store links are not QR'd.
  const qrs = await Promise.all(
    options.map((r) => (platform === "android" && r.download_url ? qrSvg(r.download_url) : null)),
  );
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-4">
      <div className="flex items-center gap-2 text-ink">
        <Icon size={18} />
        <span className="font-semibold">{name}</span>
      </div>
      {options.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Coming soon — not yet available.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {options.map((r, i) => {
            const size = formatSize(r.size_bytes);
            const released = formatDate(r.release_date);
            const apk = platform === "android" ? r.download_url : null;
            const store = storeUrl(r, platform);
            return (
              <li key={`${r.channel}-${r.version}`}>
                {apk && (
                  <a
                    href={apk}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonClasses("primary", "sm", "w-full justify-center")}
                  >
                    <Download size={15} /> Download APK
                  </a>
                )}
                {store && (
                  <a
                    href={store}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonClasses(
                      apk ? "outline" : "primary",
                      "sm",
                      `w-full justify-center${apk ? " mt-2" : ""}`,
                    )}
                  >
                    {platform === "android" ? <Smartphone size={15} /> : <Apple size={15} />}{" "}
                    {storeLabel(platform)}
                  </a>
                )}
                <p className="mt-1 text-center text-xs text-muted">
                  v{r.version}
                  {r.build_number != null ? ` (build ${r.build_number})` : ""}
                  {DOWNLOAD_BETA && apk ? <BetaPill /> : null}
                  {size ? ` · ${size}` : ""}
                  {r.min_android ? ` · Android ${r.min_android}+` : ""}
                  {apk && r.checksum_sha256 ? " · SHA-256 verified" : ""}
                  {released ? ` · ${released}` : ""}
                </p>
                {r.release_notes && (
                  <p className="mt-1 text-center text-xs text-muted">{r.release_notes}</p>
                )}
                {qrs[i] && (
                  <div className="mt-2 hidden flex-col items-center sm:flex">
                    <div
                      className="rounded-lg border border-line bg-white p-2"
                      aria-hidden
                      // Trusted: SVG generated server-side from our own release URL.
                      dangerouslySetInnerHTML={{ __html: qrs[i] as string }}
                    />
                    <p className="mt-1 text-center text-[11px] text-muted">
                      Scan to install the APK
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function AppCard({
  releases,
  app,
  title,
  blurb,
}: {
  releases: AppReleasePublic[];
  app: AppType;
  title: string;
  blurb: string;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
      <h2 className="font-display text-xl font-bold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-muted">{blurb}</p>
      {DOWNLOAD_BETA && <BetaBanner />}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <PlatformBlock releases={releases} app={app} platform="android" />
        <PlatformBlock releases={releases} app={app} platform="ios" />
      </div>
    </div>
  );
}

export const APP_COPY: Record<AppType, { title: string; blurb: string }> = {
  customer: {
    title: "Customer app",
    blurb: "Discover nearby Panditjis, book pujas, track your booking and pay securely.",
  },
  partner: {
    title: "Panditji Partner app",
    blurb:
      "Receive booking requests, manage availability, complete pujas and track earnings.",
  },
};
