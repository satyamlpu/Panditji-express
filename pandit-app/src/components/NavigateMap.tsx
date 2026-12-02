/**
 * NavigateMap (native) — the navigate-to-customer map on the active-job screen.
 *
 * Renders a react-native-maps MapView with the customer destination marker, the
 * partner's live marker, and a route polyline, plus an ETA readout and a
 * credential-free "Navigate" button (hands off to the device maps app).
 *
 * DISABLED-SAFE: on Android the Google-provider map needs
 * `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY` (surfaced here as `mapsKeyAvailable`);
 * without it we show a "Map unavailable — Maps key not configured" placeholder
 * but KEEP the Navigate link and the text ETA. iOS uses Apple Maps (no key).
 *
 * The polyline is a straight line between the two points — it is a visual guide,
 * not a claimed road route. The ETA text (passed in by the screen) is a real
 * backend road-route duration when available, otherwise a labelled estimate.
 *
 * Web never loads this file — `NavigateMap.web.tsx` is resolved there instead,
 * so `react-native-maps` is never imported into the web bundle.
 */
import { useMemo } from "react";
import { Platform, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { radius, spacing, useColors } from "../design";
import { openDirections } from "../lib/maps";
import { MapEtaBar, MapPlaceholder, type NavigateMapProps } from "./mapParts";

/** Minimum map span so a close partner+customer pair still frames sensibly. */
const MIN_DELTA = 0.012;

export function NavigateMap({
  partner,
  destination,
  destinationLabel,
  etaText,
  mapsKeyAvailable,
}: NavigateMapProps) {
  const colors = useColors();

  // Android needs the Google key; iOS renders on Apple Maps with no key.
  const canRenderMap =
    Platform.OS === "ios" || (Platform.OS === "android" && mapsKeyAvailable);

  const region = useMemo(() => {
    const pts = partner ? [partner, destination] : [destination];
    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLng + maxLng) / 2,
      latitudeDelta: Math.max(MIN_DELTA, (maxLat - minLat) * 1.8),
      longitudeDelta: Math.max(MIN_DELTA, (maxLng - minLng) * 1.8),
    };
  }, [partner, destination]);

  const navigate = () => openDirections(destination.lat, destination.lng, destinationLabel);

  return (
    <View style={{ gap: spacing.md }}>
      {canRenderMap ? (
        <View
          style={{
            height: 220,
            borderRadius: radius.lg,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <MapView
            style={{ flex: 1 }}
            provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
            region={region}
            // Embedded in a scroll view as a preview; the Navigate button opens
            // the full maps app, so we don't capture pan/zoom gestures here.
            pointerEvents="none"
          >
            <Marker
              coordinate={{ latitude: destination.lat, longitude: destination.lng }}
              title="Customer"
              description={destinationLabel}
              pinColor={colors.primary}
            />
            {partner ? (
              <Marker
                coordinate={{ latitude: partner.lat, longitude: partner.lng }}
                title="You"
                pinColor={colors.accent}
              />
            ) : null}
            {partner ? (
              <Polyline
                coordinates={[
                  { latitude: partner.lat, longitude: partner.lng },
                  { latitude: destination.lat, longitude: destination.lng },
                ]}
                strokeColor={colors.primary}
                strokeWidth={3}
              />
            ) : null}
          </MapView>
        </View>
      ) : (
        <MapPlaceholder message="Map unavailable — Maps key not configured" />
      )}
      <MapEtaBar etaText={etaText} onNavigate={navigate} />
    </View>
  );
}
