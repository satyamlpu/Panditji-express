/**
 * BookingTimeline — a vertical, status-aware history of a booking's lifecycle.
 *
 * App-local (candidate for later cross-app consolidation). Each entry shows a
 * coloured node + icon that matches the status tone, a human label, an optional
 * reason, and a formatted timestamp. The most recent event (first in the list)
 * is emphasised as the current state.
 */
import { View } from "react-native";
import type { BookingEvent } from "../types";
import { dateTime } from "../utils";
import { Icon, Txt, spacing, useColors, type IconName } from "../design";

type Tone = "primary" | "success" | "warning" | "danger" | "neutral";

const STATUS_META: Record<string, { label: string; icon: IconName; tone: Tone }> = {
  searching: { label: "Finding Panditji", icon: "search", tone: "warning" },
  awaiting_acceptance: { label: "Awaiting Panditji", icon: "clock", tone: "warning" },
  confirmed: { label: "Confirmed", icon: "checkCircle", tone: "primary" },
  en_route: { label: "On the way", icon: "navigation", tone: "primary" },
  arrived: { label: "Arrived", icon: "location", tone: "primary" },
  in_progress: { label: "Puja in progress", icon: "havan", tone: "primary" },
  completed: { label: "Completed", icon: "verified", tone: "success" },
  no_partner_available: { label: "No Panditji available", icon: "warning", tone: "danger" },
  expired: { label: "Expired", icon: "clock", tone: "neutral" },
  rejected: { label: "Declined", icon: "close", tone: "danger" },
  cancelled_customer: { label: "Cancelled", icon: "close", tone: "neutral" },
  cancelled_partner: { label: "Cancelled", icon: "close", tone: "neutral" },
  cancelled_platform: { label: "Cancelled", icon: "close", tone: "neutral" },
};

function metaFor(status: string) {
  return (
    STATUS_META[status] ?? {
      label: status.replace(/_/g, " "),
      icon: "clock" as IconName,
      tone: "neutral" as Tone,
    }
  );
}

export function BookingTimeline({ events }: { events: BookingEvent[] }) {
  const colors = useColors();
  const toneColor = (tone: Tone) =>
    tone === "success"
      ? colors.success
      : tone === "warning"
        ? colors.warning
        : tone === "danger"
          ? colors.error
          : tone === "primary"
            ? colors.primary
            : colors.inkMuted;
  // Solid fills under white (onPrimary) content need the AA-safe strong variants —
  // the bright scheme success/error fail white text in dark mode.
  const toneFill = (tone: Tone) =>
    tone === "success"
      ? colors.successStrong
      : tone === "danger"
        ? colors.errorStrong
        : toneColor(tone);

  return (
    <View>
      {events.map((e, i) => {
        const meta = metaFor(e.to_status);
        const color = toneColor(meta.tone);
        const current = i === 0;
        const last = i === events.length - 1;
        return (
          <View key={`${e.to_status}-${e.at}-${i}`} style={{ flexDirection: "row", gap: spacing.md }}>
            {/* Node + connector */}
            <View style={{ alignItems: "center", width: 28 }}>
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  backgroundColor: current ? toneFill(meta.tone) : colors.surfaceAlt,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: current ? 0 : 1,
                  borderColor: colors.border,
                }}
              >
                <Icon name={meta.icon} size={15} color={current ? colors.onPrimary : color} />
              </View>
              {!last ? (
                <View style={{ width: 2, flex: 1, backgroundColor: colors.border, marginVertical: 2 }} />
              ) : null}
            </View>
            {/* Entry */}
            <View style={{ flex: 1, paddingBottom: last ? 0 : spacing.lg }}>
              <Txt variant={current ? "bodyStrong" : "body"} color={current ? colors.ink : colors.inkSecondary}>
                {meta.label}
              </Txt>
              {e.reason ? (
                <Txt variant="caption" color={colors.inkSecondary} style={{ marginTop: 1 }}>
                  {e.reason}
                </Txt>
              ) : null}
              <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 2 }}>
                {dateTime(e.at)}
              </Txt>
            </View>
          </View>
        );
      })}
    </View>
  );
}
