"use client";

import { useRef } from "react";
import { MapPin, Navigation } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Live-tracking map container for a single booking.
 *
 * It is deliberately **map-ready, not a fake map**: the outer element carries a
 * ref (and a `data-google-map-root` hook) where a real Google Map can be
 * mounted later — e.g. `new google.maps.Map(ref.current, …)` once a key and the
 * Maps JS SDK are wired in. Until then it plots the REAL destination and (when
 * available) the REAL live partner coordinates on a lightweight schematic so the
 * geometry is honest. No street basemap is drawn and no movement is simulated.
 */
export function LiveTrackingMap({
  destLat,
  destLng,
  partnerLat,
  partnerLng,
  etaMinutes,
  freshnessSeconds,
  className,
}: {
  destLat: number;
  destLng: number;
  partnerLat?: number | null;
  partnerLng?: number | null;
  etaMinutes?: number | null;
  freshnessSeconds?: number | null;
  className?: string;
}) {
  // Where a real Google Map would attach. Kept as a ref so the integration is a
  // drop-in later; nothing is drawn into it yet.
  const mapRoot = useRef<HTMLDivElement>(null);

  const hasPartner =
    typeof partnerLat === "number" && typeof partnerLng === "number";
  const stale = (freshnessSeconds ?? 0) > 45;

  // Normalise the real coordinates into the viewBox. North is up; axes are
  // relative (not to scale) — enough to show relative position and closing gap.
  const W = 640;
  const H = 300;
  const PAD = 34;
  const pts = [
    { lat: destLat, lng: destLng },
    ...(hasPartner ? [{ lat: partnerLat as number, lng: partnerLng as number }] : []),
  ];
  let minLat = Math.min(...pts.map((p) => p.lat));
  let maxLat = Math.max(...pts.map((p) => p.lat));
  let minLng = Math.min(...pts.map((p) => p.lng));
  let maxLng = Math.max(...pts.map((p) => p.lng));
  if (maxLat - minLat < 1e-4) {
    minLat -= 0.01;
    maxLat += 0.01;
  }
  if (maxLng - minLng < 1e-4) {
    minLng -= 0.01;
    maxLng += 0.01;
  }
  const px = (lng: number) => PAD + ((lng - minLng) / (maxLng - minLng)) * (W - 2 * PAD);
  const py = (lat: number) => PAD + ((maxLat - lat) / (maxLat - minLat)) * (H - 2 * PAD);

  return (
    <div className={cn("overflow-hidden rounded-card border border-line bg-surface shadow-soft", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2.5">
        <span className="flex items-center gap-1.5 font-display text-sm font-semibold text-ink">
          <Navigation size={15} className="text-forest" /> Live tracking
        </span>
        {etaMinutes != null && (
          <span className="text-sm text-muted">
            ETA <strong className="text-forest">~{etaMinutes} min</strong>
          </span>
        )}
        {hasPartner && (
          <span className={cn("text-xs", stale ? "text-tomato" : "text-forest")}>
            {stale ? "Stale" : "Fresh"} GPS · {freshnessSeconds}s ago
          </span>
        )}
      </div>

      {/* Google-Maps mount point. Real tiles render here once the SDK is wired;
          the schematic below is the honest placeholder until then. */}
      <div
        ref={mapRoot}
        data-google-map-root
        className="relative"
        role="img"
        aria-label={
          hasPartner
            ? "Live position of the partner relative to the customer destination"
            : "Customer destination; awaiting partner GPS"
        }
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full bg-surface-2">
          {/* subtle grid so the empty area reads as a map canvas, not a blank box */}
          <defs>
            <pattern id="ltm-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M32 0H0V32" fill="none" stroke="var(--line)" strokeWidth="1" opacity="0.5" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={W} height={H} fill="url(#ltm-grid)" />

          {/* line from partner → destination (the remaining journey) */}
          {hasPartner && (
            <line
              x1={px(partnerLng as number)}
              y1={py(partnerLat as number)}
              x2={px(destLng)}
              y2={py(destLat)}
              stroke="var(--forest)"
              strokeWidth="2"
              strokeDasharray="6 5"
              opacity="0.7"
            />
          )}

          {/* destination (customer) */}
          <g className="text-tomato">
            <circle cx={px(destLng)} cy={py(destLat)} r="7" fill="currentColor" opacity="0.9" />
            <circle cx={px(destLng)} cy={py(destLat)} r="13" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.35" />
            <title>{`Destination · ${destLat.toFixed(5)}, ${destLng.toFixed(5)}`}</title>
          </g>

          {/* partner (live) */}
          {hasPartner && (
            <g className="text-forest">
              <circle cx={px(partnerLng as number)} cy={py(partnerLat as number)} r="7" fill="currentColor" />
              <circle cx={px(partnerLng as number)} cy={py(partnerLat as number)} r="13" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.4" />
              <title>{`Partner · ${(partnerLat as number).toFixed(5)}, ${(partnerLng as number).toFixed(5)}`}</title>
            </g>
          )}
        </svg>

        {!hasPartner && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-pill bg-surface/90 px-3 py-1 text-xs font-medium text-muted shadow-soft">
              Awaiting partner GPS
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-forest" /> Partner (live)
        </span>
        <span className="flex items-center gap-1.5">
          <MapPin size={13} className="text-tomato" /> Destination
        </span>
        <span className="ml-auto italic">
          Map-ready — real coordinates; Google Maps mounts here when configured.
        </span>
      </div>
    </div>
  );
}
