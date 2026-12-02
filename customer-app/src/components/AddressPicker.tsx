/**
 * AddressPicker — selectable list of the customer's saved addresses for the
 * checkout screen. App-local (candidate for later shared-design consolidation).
 *
 * Shows only real saved addresses from the backend. When the customer has none,
 * the caller renders an "add an address" prompt instead — the app never invents
 * a place or pre-fills a fake address.
 */
import { View } from "react-native";
import type { Address } from "../types";
import { addressLabel } from "../lib/location";
import { Icon, PressableScale, Txt, radius, spacing, useColors } from "../design";

export function AddressPicker({
  addresses,
  selectedId,
  onSelect,
}: {
  addresses: Address[];
  selectedId: string | null;
  onSelect: (a: Address) => void;
}) {
  const colors = useColors();
  return (
    <View style={{ gap: spacing.sm }}>
      {addresses.map((a) => {
        const selected = a.id === selectedId;
        return (
          <PressableScale
            key={a.id}
            haptic="select"
            scaleTo={0.99}
            onPress={() => onSelect(a)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: spacing.md,
              backgroundColor: selected ? colors.primaryTint : colors.surface,
              borderWidth: 1.5,
              borderColor: selected ? colors.primary : colors.border,
              borderRadius: radius.md,
              padding: spacing.md,
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: selected ? colors.primarySolid : colors.surfaceAlt,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="location" size={17} color={selected ? colors.onPrimary : colors.inkMuted} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt variant="bodyStrong" numberOfLines={1}>
                {addressLabel(a)}
              </Txt>
              <Txt variant="caption" color={colors.inkSecondary} numberOfLines={1} style={{ marginTop: 1 }}>
                {a.line}
              </Txt>
            </View>
            {selected ? <Icon name="checkCircle" size={20} color={colors.primary} /> : null}
          </PressableScale>
        );
      })}
    </View>
  );
}
