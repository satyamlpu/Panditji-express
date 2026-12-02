/**
 * NavigateMap (web) — the web build's stand-in for the native map.
 *
 * `react-native-maps` is a native module with no web support, so the web bundle
 * must never import it. Metro resolves THIS file on web (over `NavigateMap.tsx`),
 * keeping the native map out of `expo export --platform web`. The pandit app is
 * native-first; on web we show a placeholder but keep the ETA readout and the
 * credential-free "Navigate" link (which opens Google Maps in a new tab).
 */
import { View } from "react-native";
import { spacing } from "../design";
import { openDirections } from "../lib/maps";
import { MapEtaBar, MapPlaceholder, type NavigateMapProps } from "./mapParts";

export function NavigateMap({ destination, destinationLabel, etaText }: NavigateMapProps) {
  const navigate = () => openDirections(destination.lat, destination.lng, destinationLabel);
  return (
    <View style={{ gap: spacing.md }}>
      <MapPlaceholder message="Live map is available in the mobile app" />
      <MapEtaBar etaText={etaText} onNavigate={navigate} />
    </View>
  );
}
