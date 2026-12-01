import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useResource, useRefresh } from "../hooks";
import { notificationsService } from "../services";
import { dateTime } from "../utils";
import {
  Button,
  EmptyState,
  ErrorState,
  NotificationCard,
  SkeletonList,
  spacing,
  useColors,
  type IconName,
} from "../design";

function iconFor(kind: string): IconName {
  if (/book|dispatch|offer|assign|request/i.test(kind)) return "pujas";
  if (/pay|payout|ledger|earn/i.test(kind)) return "earnings";
  if (/verif|kyc|approve/i.test(kind)) return "shield";
  if (/review|rating/i.test(kind)) return "rating";
  return "alerts";
}

export default function Notifications() {
  const colors = useColors();
  const { data: items, error: loadError, reload: load } = useResource(() => notificationsService.list());
  const { refreshing, onRefresh } = useRefresh(load);
  const [marking, setMarking] = useState(false);

  const markAll = async () => {
    setMarking(true);
    try {
      await notificationsService.markAllRead();
      load();
    } catch {
      /* ignore — leave as-is */
    } finally {
      setMarking(false);
    }
  };

  // First load: show a skeleton (not a blank spinner); errors get a retry.
  if (!items) {
    if (loadError) return <ErrorState body="Could not load notifications." onRetry={load} />;
    return (
      <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}>
        <SkeletonList count={5} />
      </ScrollView>
    );
  }

  const unread = items.filter((n) => !n.read).length;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
    >
      {unread > 0 ? (
        <View style={{ marginBottom: spacing.sm }}>
          <Button
            label={marking ? "Marking…" : `Mark all read (${unread})`}
            variant="outline"
            icon="check"
            onPress={markAll}
            loading={marking}
          />
        </View>
      ) : null}

      {items.length === 0 ? (
        <EmptyState icon="alerts" title="No notifications" body="Booking offers and updates will show up here." />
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
  );
}
