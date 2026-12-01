import { router } from "expo-router";
import { RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusResource, useRefresh } from "../../hooks";
import { bookingsService } from "../../services";
import { shortDate } from "../../utils";
import {
  AppHeader,
  BookingCard,
  EmptyState,
  ErrorState,
  SkeletonList,
  TAB_BAR_SPACE,
  spacing,
  useColors,
  useStatusBarStyle,
} from "../../design";

export default function Bookings() {
  const colors = useColors();
  useStatusBarStyle("dark");
  const { data: bookings, error, reload } = useFocusResource(() => bookingsService.list(), { fallback: [] });
  const { refreshing, onRefresh } = useRefresh(reload);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surface }}>
        <AppHeader title="Your bookings" subtitle="Track and manage your pujas" />
      </SafeAreaView>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.md, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        {bookings === null ? (
          <SkeletonList count={4} />
        ) : error && bookings.length === 0 ? (
          <ErrorState
            body="We couldn't load your bookings. Check your connection and try again."
            onRetry={reload}
          />
        ) : bookings.length === 0 ? (
          <EmptyState
            icon="bookings"
            title="No bookings yet"
            body="Book a puja from the Home tab and it will show up here."
            actionLabel="Browse pujas"
            onAction={() => router.push("/(tabs)")}
          />
        ) : (
          bookings.map((b) => (
            <BookingCard
              key={b.id}
              title={b.service_title}
              code={b.code}
              price={b.price_display}
              status={b.status}
              meta={b.created_at ? shortDate(b.created_at) : undefined}
              onPress={() => router.push(`/booking/${b.id}`)}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}
