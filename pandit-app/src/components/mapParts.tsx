/**
 * mapParts — the map-independent pieces of the navigate-to-customer UI.
 *
 * Kept free of any `react-native-maps` import so BOTH the native map and the web
 * placeholder can share them, and so the web bundle never pulls in the native
 * map module. `NavigateMap` (native) composes the real map with these; the web
 * build renders the placeholder + the same ETA / Navigate row.
 */
import { View } from "react-native";
import { Button, Icon, Txt, radius, spacing, useColors } from "../design";

/** Props for the navigate-to-customer surface, shared by native + web variants. */
export interface NavigateMapProps {
  /** Live partner position (null until the first GPS fix). */
  partner: { lat: number; lng: number } | null;
  /** Customer destination. */
  destination: { lat: number; lng: number };
  /** Human address, used for the destination marker + the maps-app handoff. */
  destinationLabel: string;
  /** ETA label already resolved by the screen (road route or labelled estimate). */
  etaText: string | null;
  /** Whether the Android Google Maps key is configured (gates the Android map). */
  mapsKeyAvailable: boolean;
}

/** Grey box shown when the map can't render (no Maps key on Android, or web). */
export function MapPlaceholder({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View
      style={{
        height: 160,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: spacing.xl,
        gap: spacing.sm,
      }}
    >
      <Icon name="location" size={26} color={colors.inkMuted} />
      <Txt variant="callout" color={colors.inkSecondary} style={{ textAlign: "center" }}>
        {message}
      </Txt>
    </View>
  );
}

/** ETA readout + the credential-free "Navigate" action (opens the maps app). */
export function MapEtaBar({
  etaText,
  onNavigate,
}: {
  etaText: string | null;
  onNavigate: () => void;
}) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
      <View style={{ flex: 1 }}>
        <Txt variant="label" color={colors.inkSecondary}>
          ETA TO CUSTOMER
        </Txt>
        <Txt variant="bodyStrong" color={colors.ink}>
          {etaText ?? "Estimating…"}
        </Txt>
      </View>
      <View style={{ width: 150 }}>
        <Button label="Navigate" icon="navigation" variant="outline" size="sm" onPress={onNavigate} />
      </View>
    </View>
  );
}
