import { RefreshControl, ScrollView, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusResource, useRefresh } from "../../hooks";
import { bookingsService } from "../../services";
import { timeAgo } from "../../utils";
import type { Booking } from "../../types";
import {
  AppHeader,
  Card,
  EmptyState,
  Icon,
  PriceDisplay,
  SectionHeader,
  SkeletonList,
  TAB_BAR_SPACE,
  Txt,
  palette,
  radius,
  spacing,
  useColors,
  useStatusBarStyle,
} from "../../design";

function countSince(rows: Booking[], sinceMs: number): number {
  return rows.filter((b) => new Date(b.confirmed_at ?? b.created_at).getTime() >= sinceMs).length;
}

export default function Earnings() {
  const colors = useColors();
  useStatusBarStyle("dark");
  const { data: rows, reload } = useFocusResource(() => bookingsService.list(), { fallback: [] });
  const { refreshing, onRefresh } = useRefresh(reload);

  const completed = (rows ?? []).filter((b) => b.status === "completed");
  const nowMs = new Date().getTime();
  const weekCount = countSince(completed, nowMs - 7 * 24 * 3600 * 1000);
  const monthCount = countSince(completed, nowMs - 30 * 24 * 3600 * 1000);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surface }}>
        <AppHeader title="Earnings" subtitle="Your completed pujas & payouts" />
      </SafeAreaView>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.md }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        {rows === null ? (
          <SkeletonList count={4} />
        ) : (
          <>
            {/* Headline — completed count (honest; no parsed-money total) */}
            <LinearGradient
              colors={[palette.crimson, palette.crimsonDeep]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ borderRadius: radius.xl, padding: spacing.xl }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="checkCircle" size={16} color={palette.goldSoft} />
                <Txt variant="label" color={palette.goldSoft}>
                  Completed pujas
                </Txt>
              </View>
              <Txt variant="display" color={palette.white} style={{ marginTop: 6 }}>
                {completed.length}
              </Txt>
              <Txt variant="caption" color="rgba(234,243,236,0.8)" style={{ marginTop: 4 }}>
                Gross puja value is shown on each puja below.
              </Txt>
            </LinearGradient>

            {/* Count row — never summed money */}
            <View style={{ flexDirection: "row", gap: spacing.md }}>
              <Card style={{ flex: 1 }}>
                <Txt variant="caption" color={colors.inkSecondary}>
                  This week
                </Txt>
                <Txt variant="h2" style={{ marginTop: 4 }}>
                  {weekCount}
                </Txt>
                <Txt variant="micro" color={colors.inkMuted} style={{ marginTop: 2 }}>
                  {weekCount === 1 ? "PUJA" : "PUJAS"}
                </Txt>
              </Card>
              <Card style={{ flex: 1 }}>
                <Txt variant="caption" color={colors.inkSecondary}>
                  Last 30 days
                </Txt>
                <Txt variant="h2" style={{ marginTop: 4 }}>
                  {monthCount}
                </Txt>
                <Txt variant="micro" color={colors.inkMuted} style={{ marginTop: 2 }}>
                  {monthCount === 1 ? "PUJA" : "PUJAS"}
                </Txt>
              </Card>
            </View>

            {/* Honest payout placeholder — no fabricated analytics */}
            <Card style={{ backgroundColor: colors.surfaceAlt }} elevated={false}>
              <View style={{ flexDirection: "row", gap: spacing.md }}>
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    backgroundColor: colors.primaryTint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="wallet" size={18} color={colors.primaryText} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt variant="bodyStrong">Payout statements</Txt>
                  <Txt variant="caption" color={colors.inkSecondary} style={{ marginTop: 3 }}>
                    Detailed earnings totals and settled payouts aren&apos;t available in the app yet. Each completed
                    puja below shows its gross value; your settled payout — after platform commission — is issued
                    separately by the Pandit Ji Express finance team.
                  </Txt>
                </View>
              </View>
            </Card>

            <SectionHeader title="Recent completed pujas" style={{ marginTop: spacing.sm }} />
            {completed.length === 0 ? (
              <EmptyState
                icon="earnings"
                title="No earnings yet"
                body="Complete your first puja to see it here. Each puja shows its gross value before platform fees."
              />
            ) : (
              completed.map((b) => (
                <Card key={b.id}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md }}>
                    <View style={{ flex: 1 }}>
                      <Txt variant="bodyStrong" numberOfLines={1}>
                        {b.service_title}
                      </Txt>
                      <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 2 }}>
                        {b.code} · {timeAgo(b.confirmed_at ?? b.created_at)}
                      </Txt>
                    </View>
                    <PriceDisplay value={b.price_display} size="md" note="gross" />
                  </View>
                </Card>
              ))
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
