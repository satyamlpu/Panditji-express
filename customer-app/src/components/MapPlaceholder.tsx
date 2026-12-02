/**
 * Shown in place of a live map when it cannot render: on web (react-native-maps
 * has no web support) or when the Google Maps key is not configured. It is a
 * clear, intentional state — never a broken/blank map — and callers keep showing
 * the textual ETA and the typed address alongside it.
 */
import { View } from "react-native";
import { Icon, Txt, radius, spacing, useColors } from "../design";

export function MapPlaceholder({
  height = 200,
  title = "Map unavailable",
  body,
}: {
  height?: number;
  title?: string;
  body?: string;
}) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`${title}. ${body ?? ""}`}
      style={{
        height,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: spacing.lg,
        gap: 6,
      }}
    >
      <Icon name="location" size={24} color={colors.inkMuted} />
      <Txt variant="bodyStrong" color={colors.inkSecondary}>
        {title}
      </Txt>
      {body ? (
        <Txt variant="caption" color={colors.inkMuted} style={{ textAlign: "center" }}>
          {body}
        </Txt>
      ) : null}
    </View>
  );
}
