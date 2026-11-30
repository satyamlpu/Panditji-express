import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import { ApiError } from "../../lib/api";
import { usePolling } from "../../hooks";
import { bookingsService } from "../../services";
import { dateTime } from "../../utils";
import type { BookingDetail as Booking, BookingEvent, Tracking } from "../../types";
import {
  Avatar,
  Button,
  Card,
  FormInput,
  Icon,
  InlineError,
  Loading,
  PriceDisplay,
  StarPicker,
  StatusIndicator,
  Txt,
  spacing,
  useColors,
  haptics,
} from "../../design";

const TERMINAL = ["completed", "no_partner_available", "expired", "rejected",
  "cancelled_customer", "cancelled_partner", "cancelled_platform"];
const ASSIGNED = ["confirmed", "en_route", "arrived", "in_progress"];

export default function BookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const [b, setB] = useState<Booking | null>(null);
  const [events, setEvents] = useState<BookingEvent[]>([]);
  const [track, setTrack] = useState<Tracking | null>(null);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await bookingsService.get(id);
      setB(data);
      try {
        setEvents(await bookingsService.events(id));
      } catch {
        /* keep last events */
      }
      setTrack(ASSIGNED.includes(data.status) ? await bookingsService.tracking(id) : null);
    } catch {
      /* keep last state */
    }
  }, [id]);

  // Poll live until the booking reaches a terminal state, then stop.
  usePolling(refresh, 4000, !b || !TERMINAL.includes(b.status));

  async function pay() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await bookingsService.pay(id);
      setPaid(true);
      setMsg("Payment successful.");
      haptics.success();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Payment failed");
      haptics.error();
    } finally {
      setBusy(false);
    }
  }

  async function submitReview() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await bookingsService.review(id, rating, comment);
      setReviewed(true);
      setMsg("Thanks for your review!");
      haptics.success();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not submit review");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setErr(null);
    try {
      await bookingsService.cancel(id, "Changed plans");
      await refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not cancel");
    } finally {
      setBusy(false);
    }
  }

  if (!b) return <Loading />;

  const dispatching = ["searching", "awaiting_acceptance"].includes(b.status);
  const assigned = ASSIGNED.includes(b.status);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
      {/* Summary */}
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.md }}>
          <Txt variant="h2" style={{ flex: 1 }}>
            {b.service_title}
          </Txt>
          <StatusIndicator status={b.status} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm }}>
          <PriceDisplay value={b.price_display} size="sm" />
          <Txt variant="caption" color={colors.inkMuted}>· {b.code}</Txt>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm }}>
          <Icon name="location" size={15} color={colors.inkMuted} />
          <Txt variant="callout" color={colors.inkSecondary} style={{ flex: 1 }}>
            {b.address_line}
          </Txt>
        </View>
        {b.assigned_pandit ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Avatar name={b.assigned_pandit.name} size={40} />
            <View>
              <Txt variant="bodyStrong">{b.assigned_pandit.name ?? "Your Panditji"}</Txt>
              <Txt variant="caption" color={colors.inkSecondary}>Assigned Panditji</Txt>
            </View>
          </View>
        ) : null}
      </Card>

      {dispatching ? (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="search" size={18} color={colors.warning} />
            <Txt variant="bodyStrong">Finding a Panditji nearby…</Txt>
          </View>
          <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 6 }}>
            We&apos;re offering your request to the closest available Panditji.
          </Txt>
        </Card>
      ) : null}

      {b.status === "no_partner_available" ? (
        <Card style={{ borderColor: colors.error }}>
          <Txt variant="bodyStrong" color={colors.error}>No Panditji available</Txt>
          <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 4 }}>
            Please try again shortly or choose a scheduled time.
          </Txt>
        </Card>
      ) : null}

      {assigned && track ? (
        <Card style={{ borderColor: colors.primary }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="navigation" size={18} color={colors.primary} />
            <Txt variant="bodyStrong">Live tracking</Txt>
          </View>
          {track.has_location ? (
            <>
              <Txt variant="display" color={colors.primary} style={{ marginTop: spacing.sm }}>
                ~{track.eta_minutes} min
              </Txt>
              <Txt variant="caption" color={track.is_stale ? colors.error : colors.inkMuted} style={{ marginTop: 2 }}>
                {track.is_stale ? "Location may be outdated" : `Updated ${track.freshness_seconds}s ago`}
              </Txt>
            </>
          ) : (
            <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 6 }}>
              Waiting for the Panditji to share their location…
            </Txt>
          )}
        </Card>
      ) : null}

      {/* Payment */}
      {(assigned || b.status === "completed") && !paid ? (
        <Button label="Pay now" variant="gradient" icon="payments" onPress={pay} loading={busy} />
      ) : null}
      {paid ? (
        <Card style={{ borderColor: colors.success }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="checkCircle" size={18} color={colors.success} />
            <Txt variant="bodyStrong" color={colors.success}>Payment received</Txt>
          </View>
        </Card>
      ) : null}

      {/* Review */}
      {b.status === "completed" && !reviewed ? (
        <Card>
          <Txt variant="h3" style={{ marginBottom: spacing.md }}>Rate your Panditji</Txt>
          <View style={{ marginBottom: spacing.lg }}>
            <StarPicker value={rating} onChange={setRating} />
          </View>
          <FormInput label="Comment (optional)" value={comment} onChangeText={setComment} placeholder="How was it?" multiline />
          <Button label="Submit review" onPress={submitReview} loading={busy} disabled={rating === 0} />
        </Card>
      ) : null}

      {/* Cancel */}
      {(dispatching || b.status === "confirmed") ? (
        <Button label="Cancel booking" variant="outline" onPress={cancel} loading={busy} />
      ) : null}

      {/* History timeline */}
      {events.length > 0 ? (
        <Card>
          <Txt variant="h3" style={{ marginBottom: spacing.md }}>History</Txt>
          {events.map((e, i) => (
            <View key={i} style={{ flexDirection: "row", gap: spacing.md }}>
              <View style={{ alignItems: "center" }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: 4 }} />
                {i < events.length - 1 ? <View style={{ width: 2, flex: 1, backgroundColor: colors.border, marginVertical: 2 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: i < events.length - 1 ? spacing.md : 0 }}>
                <Txt variant="callout" style={{ textTransform: "capitalize" }}>
                  {e.to_status.replace(/_/g, " ")}
                </Txt>
                {e.reason ? <Txt variant="caption" color={colors.inkSecondary}>{e.reason}</Txt> : null}
                <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 1 }}>
                  {dateTime(e.at)}
                </Txt>
              </View>
            </View>
          ))}
        </Card>
      ) : null}

      {err ? <InlineError message={err} /> : null}
      {msg ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, padding: spacing.sm }}>
          <Icon name="checkCircle" size={16} color={colors.success} />
          <Txt variant="callout" color={colors.success}>{msg}</Txt>
        </View>
      ) : null}
      <View style={{ height: spacing.lg }} />
    </ScrollView>
  );
}
