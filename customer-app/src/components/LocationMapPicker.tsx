/**
 * Map-based location picker for checkout (native). A draggable pin the customer
 * can move (or tap to place); its coordinate is reported via onChange, and a
 * reverse-geocoded address label (resolved through the backend geo proxy) is
 * shown beneath the map. Falls back to a clear placeholder when the Google Maps
 * key is not configured, so the booking flow is never blocked.
 */
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE, type Region } from "react-native-maps";
import { Icon, Txt, radius, spacing, useColors } from "../design";
import { mapsEnabled } from "../lib/env";
import type { Coord } from "../lib/location";
import { MapPlaceholder } from "./MapPlaceholder";

const DELTA = 0.012; // ~1.3km span — street-level framing

export function LocationMapPicker({
  value,
  onChange,
  label,
  height = 200,
}: {
  value: Coord;
  onChange: (c: Coord) => void;
  /** Reverse-geocoded address label for the current pin (resolved by the caller). */
  label?: string | null;
  height?: number;
}) {
  const colors = useColors();
  const mapRef = useRef<MapView | null>(null);
  // Initial framing. MapView reads `initialRegion` only at mount; later
  // coordinate changes animate the camera imperatively (no state → no cascade).
  const initialRegion: Region = {
    latitude: value.lat,
    longitude: value.lng,
    latitudeDelta: DELTA,
    longitudeDelta: DELTA,
  };

  // Recenter when the coordinate changes from outside (e.g. "use my location").
  useEffect(() => {
    mapRef.current?.animateToRegion(
      { latitude: value.lat, longitude: value.lng, latitudeDelta: DELTA, longitudeDelta: DELTA },
      350,
    );
  }, [value.lat, value.lng]);

  if (!mapsEnabled()) {
    return (
      <MapPlaceholder
        height={height}
        title="Map unavailable"
        body="Maps key not configured — your typed address is used instead."
      />
    );
  }

  const move = (lat: number, lng: number) => onChange({ lat, lng });

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ height, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: colors.border }}>
        <MapView
          ref={mapRef}
          style={{ flex: 1 }}
          provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
          initialRegion={initialRegion}
          onPress={(e) => move(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude)}
        >
          <Marker
            draggable
            coordinate={{ latitude: value.lat, longitude: value.lng }}
            onDragEnd={(e) => move(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude)}
          />
        </MapView>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="location" size={13} color={colors.inkMuted} />
        <Txt variant="caption" color={colors.inkSecondary} style={{ flex: 1 }} numberOfLines={2}>
          {label ?? "Drag the pin to set the exact puja location."}
        </Txt>
      </View>
    </View>
  );
}
