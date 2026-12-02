/**
 * Web variant: no react-native-maps on web. We keep the textual ETA (preferring
 * the backend road route, else the poll's labelled estimate) and never draw a
 * broken map.
 */
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Icon, Txt, spacing, useColors } from "../design";
import { geoService, type RouteResult } from "../services";
import type { Tracking } from "../types";
import { MapPlaceholder } from "./MapPlaceholder";

export function TrackingMap({ tracking, height = 220 }: { tracking: Tracking; height?: number }) {
  const colors = useColors();
  const [route, setRoute] = useState<RouteResult | null>(null);
  const hasPartner = tracking.has_location && tracking.lat != null && tracking.lng != null;

  useEffect(() => {
    if (!hasPartner) return;
    let active = true;
    geoService
      .route(tracking.lat as number, tracking.lng as number, tracking.dest_lat, tracking.dest_lng)
      .then((r) => active && setRoute(r));
    return () => {
      active = false;
    };
  }, [tracking.lat, tracking.lng, tracking.dest_lat, tracking.dest_lng, hasPartner]);

  return (
    <View>
      <MapPlaceholder height={height} title="Map not available on web" body="Showing the estimated arrival time below." />
      {route?.duration_text ? (
        <Txt variant="display" color={colors.primary} style={{ marginTop: spacing.sm }}>
          {route.duration_text}
          {route.distance_text ? (
            <Txt variant="caption" color={colors.inkMuted}>{`  ·  ${route.distance_text} by road`}</Txt>
          ) : null}
        </Txt>
      ) : tracking.eta_minutes != null ? (
        <>
          <Txt variant="display" color={colors.primary} style={{ marginTop: spacing.sm }}>
            ~{tracking.eta_minutes} min
          </Txt>
          <Txt variant="caption" color={colors.inkMuted}>
            Estimated (direct distance)
          </Txt>
        </>
      ) : null}
      {!hasPartner ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 }}>
          <Icon name="navigation" size={14} color={colors.inkMuted} />
          <Txt variant="callout" color={colors.inkSecondary}>
            Waiting for the Panditji to share their location…
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
