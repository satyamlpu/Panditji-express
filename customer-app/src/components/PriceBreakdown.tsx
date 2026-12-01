/**
 * PriceBreakdown — an honest, itemised summary for the checkout screen.
 *
 * App-local (candidate for later cross-app consolidation into the shared design
 * system). It renders only what the backend actually tells us: the puja's
 * `price_display` ("₹1,500" or "On request"). It invents no fees, taxes or
 * discounts, and states plainly that samagri is settled directly with the
 * Panditji and that payment is collected only after the puja.
 */
import { View } from "react-native";
import { Icon, PriceDisplay, Txt, spacing, useColors } from "../design";

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: spacing.md,
        paddingVertical: spacing.sm,
      }}
    >
      <View style={{ flex: 1 }}>
        <Txt variant="body">{label}</Txt>
        {hint ? (
          <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 1 }}>
            {hint}
          </Txt>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function PriceBreakdown({
  price,
  samagriCount = 0,
}: {
  /** The service's backend `price_display` string. */
  price: string;
  /** How many optional samagri items the customer flagged (a note, not a charge). */
  samagriCount?: number;
}) {
  const colors = useColors();
  const onRequest = /request/i.test(price);
  return (
    <View>
      <Row label="Puja dakshina" hint={onRequest ? "Confirmed by your Panditji" : undefined}>
        <PriceDisplay value={price} size="sm" />
      </Row>
      <View style={{ height: 1, backgroundColor: colors.border }} />
      <Row
        label="Samagri"
        hint={
          samagriCount > 0
            ? `${samagriCount} item${samagriCount > 1 ? "s" : ""} — arranged by your Panditji`
            : "Arranged by your Panditji, if needed"
        }
      >
        <Txt variant="callout" color={colors.inkSecondary}>
          Paid directly
        </Txt>
      </Row>
      <View style={{ height: 1, backgroundColor: colors.border }} />
      <Row label="Total payable now">
        <Txt variant="bodyStrong" color={colors.success}>
          ₹0
        </Txt>
      </Row>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          marginTop: spacing.sm,
        }}
      >
        <Icon name="shield" size={14} color={colors.primary} />
        <Txt variant="caption" color={colors.inkSecondary} style={{ flex: 1 }}>
          No payment is taken now. You pay after the puja is complete.
        </Txt>
      </View>
    </View>
  );
}
