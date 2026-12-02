/**
 * Live-tracking map (native) for an assigned booking. Shows the customer
 * (destination) marker, the assigned partner's live marker, and a direct
 * connector line between them. ETA text prefers the backend road route
 * (/geo/route); when that is unavailable it falls back to the poll's
 * haversine-based estimate, explicitly labelled an estimate — a straight-line
 * distance is never presented as a road distance.
 *
 * Driven by the existing tracking poll (the parent passes fresh `tracking` every
 * few seconds); ready to swap the poll for realtime later with no UI change.
 */
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { Icon, Txt, radius, spacing, useColors } from "../design";
import { mapsEnabled } from "../lib/env";
import { geoService, type RouteResult } from "../services";
import type { Tracking } from "../types";
import { MapPlaceholder } from "./MapPlaceholder";

function EtaLine({ tracking, route }: { tracking: Tracking; route: RouteResult | null }) {
  const colors = useColors();
  if (route?.duration_text) {
    return (
      <Txt variant="display" color={colors.primary} style={{ marginTop: spacing.sm }}>
        {route.duration_text}
        {route.distance_text ? (
          <Txt variant="caption" color={colors.inkMuted}>{`  ·  ${route.distance_text} by road`}</Txt>
        ) : null}
      </Txt>
    );
  }
  if (tracking.eta_minutes != null) {
    return (
      <>
        <Txt variant="display" color={colors.primary} style={{ marginTop: spacing.sm }}>
          ~{tracking.eta_minutes} min
        </Txt>
        <Txt variant="caption" color={colors.inkMuted}>
          Estimated (direct distance) — refining with live route
        </Txt>
      </>
    );
  }
  return null;
}

export function TrackingMap({ tracking, height = 220 }: { tracking: Tracking; height?: number }) {
  const colors = useColors();
  const mapRef = useRef<MapView | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);

  const hasPartner = tracking.has_location && tracking.lat != null && tracking.lng != null;
  const partner = hasPartner ? { latitude: tracking.lat as number, longitude: tracking.lng as number } : null;
  const dest = { latitude: tracking.dest_lat, longitude: tracking.dest_lng };

  // Road ETA from the backend, refreshed only when the partner moves a
  // meaningful amount (rounded to ~100m) to avoid a lookup every poll tick.
  const pKey = partner ? `${partner.latitude.toFixed(3)},${partner.longitude.toFixed(3)}` : "";
  useEffect(() => {
    if (!partner) return;
    let active = true;
    geoService
      .route(partner.latitude, partner.longitude, dest.latitude, dest.longitude)
      .then((r) => active && setRoute(r));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pKey, dest.latitude, dest.longitude]);

  // Keep both markers in view as the partner moves.
  useEffect(() => {
    if (!mapsEnabled() || !partner) return;
    mapRef.current?.fitToCoordinates([partner, dest], {
      edgePadding: { top: 48, right: 48, bottom: 48, left: 48 },
      animated: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pKey]);

  if (!mapsEnabled()) {
    return (
      <View>
        <MapPlaceholder
          height={height}
          title="Map unavailable"
          body="Maps key not configured — showing the estimated arrival time below."
        />
        <EtaLine tracking={tracking} route={partner ? route : null} />
        {!hasPartner ? (
          <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 6 }}>
            Waiting for the Panditji to share their location…
          </Txt>
        ) : null}
      </View>
    );
  }

  const initialRegion = {
    latitude: partner ? (partner.latitude + dest.latitude) / 2 : dest.latitude,
    longitude: partner ? (partner.longitude + dest.longitude) / 2 : dest.longitude,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  };

  return (
    <View>
      <View style={{ height, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: colors.border }}>
        <MapView
          ref={mapRef}
          style={{ flex: 1 }}
          provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
          initialRegion={initialRegion}
        >
          <Marker coordinate={dest} title="Puja location" pinColor={colors.primary} />
          {partner ? (
            <>
              <Marker coordinate={partner} title={tracking.pandit_name ?? "Your Panditji"} pinColor={colors.accent} />
              {/* A direct connector line — NOT a road path. Road distance/time, when
                  known, is shown as text from the routing API below. */}
              <Polyline
                coordinates={[partner, dest]}
                strokeColor={colors.primary}
                strokeWidth={2}
                lineDashPattern={[6, 6]}
              />
            </>
          ) : null}
        </MapView>
      </View>
      <EtaLine tracking={tracking} route={partner ? route : null} />
      {hasPartner ? (
        <Txt variant="caption" color={tracking.is_stale ? colors.error : colors.inkMuted} style={{ marginTop: 2 }}>
          {tracking.is_stale ? "Location may be outdated" : `Updated ${tracking.freshness_seconds}s ago`}
        </Txt>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 }}>
          <Icon name="navigation" size={14} color={colors.inkMuted} />
          <Txt variant="callout" color={colors.inkSecondary}>
            Waiting for the Panditji to share their location…
          </Txt>
        </View>
      )}
    </View>
  );
}
