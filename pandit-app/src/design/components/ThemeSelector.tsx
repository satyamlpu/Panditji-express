/**
 * ThemeSelector — a three-way segmented control (Light / Dark / System) wired to
 * the persisted theme preference. Drop into any settings / profile screen; the
 * choice applies instantly and survives relaunches. Shared design system —
 * mirrored byte-identically into both apps.
 */
import { Pressable, Text, View } from "react-native";
import { radius, type as typeScale } from "../tokens";
import { useTheme, type ThemePreference } from "../theme";

const OPTIONS: { key: ThemePreference; label: string }[] = [
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  { key: "system", label: "System" },
];

export function ThemeSelector() {
  const { preference, setPreference, colors } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      style={{
        flexDirection: "row",
        backgroundColor: colors.surfaceAlt,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        padding: 4,
        gap: 4,
      }}
    >
      {OPTIONS.map((o) => {
        const active = preference === o.key;
        return (
          <Pressable
            key={o.key}
            onPress={() => setPreference(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${o.label} theme`}
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radius.pill,
              backgroundColor: active ? colors.primarySolid : "transparent",
            }}
          >
            <Text
              allowFontScaling
              style={{
                fontSize: typeScale.label.fontSize,
                lineHeight: typeScale.label.lineHeight,
                fontWeight: typeScale.label.fontWeight,
                color: active ? colors.onPrimary : colors.inkSecondary,
              }}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
