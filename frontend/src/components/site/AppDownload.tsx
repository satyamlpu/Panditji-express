import QRCode from "qrcode";
import { Smartphone, Apple, Download } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import type { AppReleasePublic } from "@/lib/serverApi";

export type AppType = "customer" | "partner";
export type Platform = "android" | "ios";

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

// How a given (platform, channel) is presented. Production → store listing;
// beta → APK (Android) / TestFlight (iOS). Labels are presentational only.
export function optionLabel(platform: Platform, channel: string): string {
  if (channel === "production") return platform === "android" ? "Google Play" : "App Store";
  return platform === "android" ? "Android beta (APK)" : "iOS TestFlight";
}

/** Live, verified builds for an (app, platform) that actually have a download
 *  target — production before beta, newest-known first. A build with no URL is
 *  intentionally excluded (the UI then shows an honest "coming soon"). */
export function pick(
  releases: AppReleasePublic[],
  app: AppType,
  platform: Platform,
): AppReleasePublic[] {
  return releases
    .filter((r) => r.app_type === app && r.platform === platform && r.download_url)
    .sort((a, b) => (a.channel < b.channel ? 1 : -1));
}

function formatSize(bytes?: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
  const qrs = await Promise.all(options.map((r) => qrSvg(r.download_url as string)));
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-4">
      <div className="flex items-center gap-2 text-ink">
        <Icon size={18} />
        <span className="font-semibold">{name}</span>
      </div>
      {options.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Coming soon — not yet available.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {options.map((r, i) => {
            const size = formatSize(r.size_bytes);
            return (
              <li key={`${r.channel}-${r.version}`}>
                <a
                  href={r.download_url as string}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClasses("primary", "sm", "w-full justify-center")}
                >
                  <Download size={15} /> {optionLabel(platform, r.channel)}
                </a>
                <p className="mt-1 text-center text-xs text-muted">
                  v{r.version}
                  {r.build_number != null ? ` (build ${r.build_number})` : ""}
                  {size ? ` · ${size}` : ""}
                  {r.min_android ? ` · Android ${r.min_android}+` : ""}
                  {r.checksum_sha256 ? " · SHA-256 verified" : ""}
                </p>
                {qrs[i] && (
                  <div className="mt-2 hidden flex-col items-center sm:flex">
                    <div
                      className="rounded-lg border border-line bg-white p-2"
                      aria-hidden
                      // Trusted: SVG generated server-side from our own release URL.
                      dangerouslySetInnerHTML={{ __html: qrs[i] as string }}
                    />
                    <p className="mt-1 text-center text-[11px] text-muted">
                      Scan to open on your phone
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
