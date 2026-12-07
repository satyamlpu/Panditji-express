import { router } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "../../lib/api";
import { setIntendedOnline } from "../../lib/presenceStore";
import { useI18n } from "../../lib/i18n";
import { usePolling } from "../../hooks";
import { ProtectedActivity, useActivityLock } from "../../lib/updates";
import { bookingsService, offersService, partnerService } from "../../services";
import { ACTIVE_STATES } from "../../constants";
import { secondsLeft } from "../../utils";
import { OfferCard } from "../../components/OfferCard";
import { useOfferArrival } from "../../components/useOfferArrival";
import type { Booking, Offer, Pandit } from "../../types";
import {
  Avatar,
  EmptyState,
  Icon,
  InlineError,
  Loading,
  PriceDisplay,
  StatusIndicator,
  TAB_BAR_SPACE,
  Txt,
  Card,
  palette,
  radius,
  spacing,
  elevation,
  useColors,
  haptics,
} from "../../design";

export default function Dashboard() {
  const colors = useColors();
  const { t } = useI18n();
  const [me, setMe] = useState<Pandit | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [active, setActive] = useState<Booking | null>(null);
  const [all, setAll] = useState<Booking[]>([]);
  const [toggling, setToggling] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [, setTick] = useState(0);

  // A live incoming offer is a protected activity — don't cover it with an
  // update prompt while the partner is deciding (countdowns are running).
  useActivityLock(ProtectedActivity.Offer, offers.length > 0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const p = await partnerService.profile({ signal });
      if (signal?.aborted) return; // screen left mid-poll — don't act on it
      if (p.status !== "approved") {
        router.replace("/onboard");
        return;
      }
      setMe(p);
      // Keep presence intent in sync with the authoritative server status. The
      // app-level PresenceProvider owns the heartbeat cadence now, so the
      // dashboard no longer pings liveness itself (heartbeat is decoupled from
      // this poll and from the focused screen).
      setIntendedOnline(p.availability === "online");

      const bookings = await bookingsService.list({ signal });
      if (signal?.aborted) return;
      setAll(bookings);
      const act = bookings.find((b) => ACTIVE_STATES.includes(b.status)) ?? null;
      setActive(act);

      if (p.availability === "online" && !act) {
        const live = await offersService.list({ signal });
        if (signal?.aborted) return;
        setOffers(live);
      } else {
        setOffers([]);
      }
    } catch {
      /* keep last good state; an abort is intentional, a 401 bounces to login */
    }
  }, []);

  // Poll the dashboard every 8s to refresh bookings/offers (each refresh does up
  // to 3 serial cross-region calls, so 3s overlapped badly on a slow/cold
  // backend); the 1s tick is a local re-render for offer countdowns only — no
  // network. Liveness heartbeat is NOT driven from here anymore — PresenceProvider
  // owns it app-wide, decoupled from this screen.
  usePolling(refresh, 8000);
  usePolling(() => setTick((n) => n + 1), 1000);

  // Vibration + haptics + sound-seam the moment a new offer arrives.
  useOfferArrival(offers.map((o) => o.booking_id));

  async function toggleOnline() {
    if (!me) return;
    const next = me.availability === "online" ? "offline" : "online";
    setToggling(true);
    setErr(null);
    try {
      const p = await partnerService.setAvailability(next);
      setMe(p);
      haptics.success();
      refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not change availability");
    } finally {
      setToggling(false);
    }
  }

  async function respond(bookingId: string, action: "accept" | "reject") {
    setActing(bookingId + action);
    setErr(null);
    try {
      await offersService.respond(bookingId, action);
      if (action === "accept") {
        haptics.success();
        router.push(`/job/${bookingId}`);
      }
      await refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "That request is no longer available");
      await refresh();
    } finally {
      setActing(null);
    }
  }

  if (!me) return <Loading />;

  const online = me.availability === "online";
  const busy = me.availability === "busy" || !!active;

  // Honest activity stats — COUNTS only. We never parse the `price_display`
  // string into money for a total; the Earnings tab shows real per-puja value.
  const completed = all.filter((b) => b.status === "completed");
  const now = new Date();
  const weekAgo = now.getTime() - 7 * 24 * 3600 * 1000;
  const weekCount = completed.filter(
    (b) => new Date(b.confirmed_at ?? b.created_at).getTime() >= weekAgo,
  ).length;
  const ratingValue = me.rating_avg != null ? me.rating_avg.toFixed(1) : "New";

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <LinearGradient colors={[palette.crimsonDeep, palette.crimson]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <SafeAreaView edges={["top"]}>
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.lg }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <Avatar name={me.name} size={46} />
              <View style={{ flex: 1 }}>
                <Txt variant="micro" color={palette.goldSoft}>
                  NAMASTE
                </Txt>
                <Txt variant="h3" color={palette.white} numberOfLines={1}>
                  {me.name || "Partner"}
                </Txt>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 }}>
                  <Icon name="location" size={12} color="rgba(234,243,236,0.8)" />
                  <Txt variant="caption" color="rgba(234,243,236,0.85)">
                    {me.city || "Kanpur"}
                  </Txt>
                </View>
              </View>
              {/* Live availability pill */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: "rgba(255,255,255,0.14)",
                  borderRadius: radius.pill,
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: online ? "#4ADE80" : "rgba(234,243,236,0.6)",
                  }}
                />
                <Txt variant="micro" color={palette.white}>
                  {online ? "ONLINE" : "OFFLINE"}
                </Txt>
              </View>
            </View>

            {/* Honest activity stats (counts + rating, never parsed money) */}
            <View style={{ flexDirection: "row", gap: spacing.md, marginTop: spacing.lg }}>
              <HeaderStat label="This week" value={String(weekCount)} />
              <HeaderStat label="Completed" value={String(completed.length)} />
              <HeaderStat label="Rating" value={ratingValue} />
            </View>
          </View>
        </SafeAreaView>
      </LinearGradient>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.md }}>
        {/* Availability toggle */}
        <Card
          onPress={!busy ? toggleOnline : undefined}
          style={{ borderColor: online ? colors.success : colors.border, borderWidth: 1.5 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, flex: 1 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: online ? colors.successTint : colors.surfaceAlt,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="power" size={22} color={online ? colors.success : colors.inkMuted} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="h3">{busy ? t("onABooking") : online ? t("youreOnline") : t("youreOffline")}</Txt>
                <Txt variant="caption" color={colors.inkSecondary}>
                  {busy ? t("busyHint") : online ? t("onlineHint") : t("offlineHint")}
                </Txt>
              </View>
            </View>
            {!busy ? (
              <View
                style={{
                  paddingHorizontal: spacing.lg,
                  paddingVertical: 9,
                  borderRadius: radius.pill,
                  backgroundColor: online ? colors.successStrong : colors.primarySolid,
                  opacity: toggling ? 0.6 : 1,
                }}
              >
                <Txt variant="label" color="#fff">
                  {online ? t("goOffline") : t("goOnline")}
                </Txt>
              </View>
            ) : null}
          </View>
        </Card>

        {err ? <InlineError message={err} /> : null}

        {/* Active booking */}
        {active ? (
          <Card onPress={() => router.push(`/job/${active.id}`)} style={{ borderColor: colors.accent, borderWidth: 1.5 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Txt variant="h3">Active puja</Txt>
              <StatusIndicator status={active.status} />
            </View>
            <Txt variant="bodyStrong" style={{ marginTop: spacing.sm }}>
              {active.service_title}
            </Txt>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
              <Icon name="location" size={14} color={colors.inkMuted} />
              <Txt variant="callout" color={colors.inkSecondary} style={{ flex: 1 }}>
                {active.address_line}
              </Txt>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.md }}>
              <PriceDisplay value={active.price_display} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Txt variant="label" color={colors.primary}>
                  Open job
                </Txt>
                <Icon name="forward" size={16} color={colors.primary} />
              </View>
            </View>
          </Card>
        ) : null}

        {/* Incoming requests — the flagship OfferCard */}
        {!active && online ? (
          <>
            <Txt variant="h3" style={{ marginTop: spacing.sm }}>
              {offers.length ? t("incomingRequests") : t("waitingForRequests")}
            </Txt>
            {offers.length === 0 ? (
              <EmptyState
                icon="alerts"
                title="No requests right now"
                body="You'll be notified the moment a nearby customer books a puja you offer."
              />
            ) : (
              offers.map((o) => (
                <OfferCard
                  key={o.booking_id}
                  offer={o}
                  secondsRemaining={secondsLeft(o.expires_at)}
                  accepting={acting === o.booking_id + "accept"}
                  declining={acting === o.booking_id + "reject"}
                  onAccept={() => respond(o.booking_id, "accept")}
                  onDecline={() => respond(o.booking_id, "reject")}
                />
              ))
            )}
          </>
        ) : null}

        {/* Offline hint */}
        {!active && !online ? (
          <EmptyState
            icon="night"
            title={t("youreOffline")}
            body="Go online above to start receiving puja booking requests from customers near you."
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function HeaderStat({ label, value }: { label: string; value: string }) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "rgba(255,255,255,0.12)",
        borderRadius: radius.md,
        paddingVertical: spacing.md,
        paddingHorizontal: spacing.sm,
        ...elevation.none,
      }}
    >
      <Txt variant="micro" color="rgba(234,243,236,0.8)" numberOfLines={1}>
        {label.toUpperCase()}
      </Txt>
      <Txt variant="h3" color={palette.white} numberOfLines={1} style={{ marginTop: 2 }}>
        {value}
      </Txt>
    </View>
  );
}
