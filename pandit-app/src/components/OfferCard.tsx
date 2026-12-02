/**
 * OfferCard — the flagship "incoming booking request" card (Rapido-style).
 *
 * Prominent, high-contrast, and built entirely from the shared design system.
 * It surfaces everything a Panditji needs to decide in seconds: the puja, its
 * reference, the customer's area, distance, when it came in, and the estimated
 * earnings — with a SERVER-AUTHORITATIVE countdown driven by the offer's real
 * `offered_at` → `expires_at` window (never a client clock), and large
 * Accept / Decline targets.
 *
 * App-local (noted for later consolidation into the shared system).
 */
import { useMemo } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { Offer } from "../types";
import { secondsBetween, timeAgo } from "../utils";
import {
  Button,
  Icon,
  PriceDisplay,
  Txt,
  radius,
  spacing,
  elevation,
  useColors,
  type IconName,
} from "../design";
import { useI18n } from "../lib/i18n";

/** Circular countdown — fraction is the share of the offer window still left. */
function CountdownRing({
  seconds,
  fraction,
  urgent,
}: {
  seconds: number;
  fraction: number;
  urgent: boolean;
}) {
  const colors = useColors();
  const size = 56;
  const stroke = 5;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, fraction));
  const progress = urgent ? colors.error : colors.primaryText;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {/* Rotate so the arc depletes from the top (12 o'clock). */}
      <View style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Svg width={size} height={size}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={stroke} fill="none" />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={progress}
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - clamped)}
            strokeLinecap="round"
          />
        </Svg>
      </View>
      <Txt variant="h3" color={urgent ? colors.error : colors.ink} style={{ fontVariant: ["tabular-nums"] }}>
        {seconds}
      </Txt>
    </View>
  );
}

function InfoRow({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
      <View
        style={{
          width: 30,
          height: 30,
          borderRadius: 15,
          backgroundColor: colors.surfaceAlt,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={icon} size={15} color={colors.inkSecondary} />
      </View>
      <View style={{ flex: 1 }}>
        <Txt variant="micro" color={colors.inkMuted}>
          {label.toUpperCase()}
        </Txt>
        <Txt variant="callout" color={colors.ink} numberOfLines={2}>
          {value}
        </Txt>
      </View>
    </View>
  );
}

export function OfferCard({
  offer,
  secondsRemaining,
  onAccept,
  onDecline,
  accepting,
  declining,
}: {
  offer: Offer;
  secondsRemaining: number;
  onAccept: () => void;
  onDecline: () => void;
  accepting?: boolean;
  declining?: boolean;
}) {
  const colors = useColors();
  const { t } = useI18n();
  const urgent = secondsRemaining <= 10;
  const expiring = secondsRemaining <= 0;

  const fraction = useMemo(() => {
    const total = secondsBetween(offer.offered_at, offer.expires_at);
    return secondsRemaining / total;
  }, [offer.offered_at, offer.expires_at, secondsRemaining]);

  const area = offer.landmark ? `${offer.address_line} · Near ${offer.landmark}` : offer.address_line;

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: radius.xl,
        borderWidth: 2,
        borderColor: urgent ? colors.error : colors.accent,
        overflow: "hidden",
        ...elevation.e2,
      }}
    >
      {/* Attention banner */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.sm,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
          backgroundColor: urgent ? colors.errorTint : colors.primaryTint,
        }}
      >
        <Icon name={urgent ? "warning" : "alertsActive"} size={16} color={urgent ? colors.error : colors.primaryText} />
        <Txt variant="label" color={urgent ? colors.error : colors.primaryText} style={{ flex: 1 }}>
          {t("newRequest")}
        </Txt>
        <Txt variant="micro" color={urgent ? colors.error : colors.primaryText}>
          {expiring ? t("expiring") : `${secondsRemaining}s ${t("toRespond")}`}
        </Txt>
      </View>

      <View style={{ padding: spacing.lg, gap: spacing.md }}>
        {/* Title + countdown */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Txt variant="h2" numberOfLines={2}>
              {offer.service_title}
            </Txt>
            <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 2 }}>
              #{offer.code}
            </Txt>
          </View>
          <CountdownRing seconds={secondsRemaining} fraction={fraction} urgent={urgent} />
        </View>

        {/* Details */}
        <View style={{ gap: spacing.md }}>
          <InfoRow icon="location" label={t("customerArea")} value={area} />
          <View style={{ flexDirection: "row", gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <InfoRow
                icon="navigation"
                label={t("distance")}
                value={offer.distance_km != null ? `${offer.distance_km.toFixed(1)} km` : "—"}
              />
            </View>
            <View style={{ flex: 1 }}>
              <InfoRow icon="clock" label={t("requested")} value={timeAgo(offer.offered_at)} />
            </View>
          </View>
        </View>

        {/* Earnings */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: colors.surfaceAlt,
            borderRadius: radius.md,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="wallet" size={16} color={colors.inkSecondary} />
            <Txt variant="label" color={colors.inkSecondary}>
              {t("estimatedEarnings")}
            </Txt>
          </View>
          <PriceDisplay value={offer.price_display} size="lg" />
        </View>

        {/* Actions — large targets, Accept emphasised */}
        <View style={{ flexDirection: "row", gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Button
              label={t("decline")}
              variant="outline"
              size="lg"
              icon="close"
              loading={declining}
              onPress={onDecline}
            />
          </View>
          <View style={{ flex: 1.5 }}>
            <Button
              label={t("accept")}
              variant="gradient"
              size="lg"
              iconRight="check"
              loading={accepting}
              onPress={onAccept}
              haptic="success"
            />
          </View>
        </View>
      </View>
    </View>
  );
}
