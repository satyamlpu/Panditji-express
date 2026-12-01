import { RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusResource, useRefresh } from "../../hooks";
import { notificationsService } from "../../services";
import { dateTime } from "../../utils";
import {
  AppHeader,
  EmptyState,
  ErrorState,
  NotificationCard,
  SkeletonList,
  TAB_BAR_SPACE,
  spacing,
  useColors,
  useStatusBarStyle,
  type IconName,
} from "../../design";

// Map backend notification kinds to a fitting vector icon.
function iconFor(kind: string): IconName {
  if (/book|dispatch|offer|assign/i.test(kind)) return "bookings";
  if (/pay|refund|ledger/i.test(kind)) return "payments";
  if (/track|arriv|route|location/i.test(kind)) return "navigation";
  if (/review|rating/i.test(kind)) return "rating";
  return "alerts";
}

export default function Notifications() {
  const colors = useColors();
  useStatusBarStyle("dark");
  // On focus: load the list and mark everything read (fire-and-forget).
  const { data: items, error, reload } = useFocusResource(
    async () => {
      const list = await notificationsService.list();
      notificationsService.markAllRead().catch(() => {});
      return list;
    },
    { fallback: [] },
  );
  const { refreshing, onRefresh } = useRefresh(reload);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surface }}>
        <AppHeader title="Alerts" subtitle="Booking updates & announcements" />
      </SafeAreaView>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.sm, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        {items === null ? (
          <SkeletonList count={5} />
        ) : error && items.length === 0 ? (
          <ErrorState
            body="We couldn't load your alerts. Check your connection and try again."
            onRetry={reload}
          />
        ) : items.length === 0 ? (
          <EmptyState icon="alerts" title="You're all caught up" body="Booking offers and updates will show up here." />
        ) : (
          items.map((n) => (
            <NotificationCard
              key={n.id}
              title={n.title}
              body={n.body}
              read={n.read}
              icon={iconFor(n.kind)}
              time={dateTime(n.created_at)}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}
