import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import { ApiError } from "../../lib/api";
import { razorpayEnabled } from "../../lib/env";
import { usePolling } from "../../hooks";
import { ProtectedActivity, useActivityLock } from "../../lib/updates";
import { BookingTimeline, TrackingMap, RazorpayCheckout, type CheckoutOutcome } from "../../components";
import { bookingsService, paymentsService, type RazorpayOrder } from "../../services";
import type { BookingDetail as Booking, BookingEvent, Tracking } from "../../types";
import {
  Avatar,
  Button,
  Card,
  ErrorState,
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
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const [order, setOrder] = useState<RazorpayOrder | null>(null);
  const [checkoutVisible, setCheckoutVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  // Live location tracking and an ongoing puja are protected activities: suppress
  // update prompts/reloads while either is active (payment is locked in RazorpayCheckout).
  useActivityLock(ProtectedActivity.Tracking, track != null);
  useActivityLock(ProtectedActivity.Puja, b?.status === "in_progress");

  const refresh = useCallback(async () => {
    try {
      const data = await bookingsService.get(id);
      setB(data);
      setLoadError(false);
      try {
        setEvents(await bookingsService.events(id));
      } catch {
        /* keep last events */
      }
      setTrack(ASSIGNED.includes(data.status) ? await bookingsService.tracking(id) : null);
    } catch {
      // Keep the last good state if we had one; otherwise surface a retry.
      setLoadError(true);
    }
  }, [id]);

  // Poll live until the booking reaches a terminal state, then stop.
  usePolling(refresh, 4000, !b || !TERMINAL.includes(b.status));

  // Settle the booking. When Razorpay is configured client-side AND the backend
  // runs the razorpay provider, open the hosted checkout; otherwise fall back to
  // the sandbox mock path so a booking still completes. Success is never trusted
  // from the client — the backend confirms via its signed webhook.
  async function pay() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      if (razorpayEnabled()) {
        try {
          const o = await paymentsService.createRazorpayOrder(id);
          setOrder(o);
          setCheckoutVisible(true);
          return; // outcome handled by onCheckoutResult
        } catch (e) {
          // provider_disabled (backend still on mock) → fall through to mock pay.
          if (!(e instanceof ApiError) || e.code !== "provider_disabled") throw e;
        }
      }
      await mockPay();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Payment failed");
      haptics.error();
    } finally {
      setBusy(false);
    }
  }

  async function mockPay() {
    await bookingsService.pay(id);
    setPaid(true);
    setMsg("Payment successful.");
    haptics.success();
  }

  function onCheckoutResult(outcome: CheckoutOutcome) {
    setCheckoutVisible(false);
    setOrder(null);
    if (outcome === "success") {
      // Do NOT mark paid from the client; the webhook confirms server-side.
      setAwaitingConfirm(true);
      setMsg("Payment submitted — we'll confirm it shortly.");
      haptics.success();
      void refresh();
    } else if (outcome === "failed") {
      setErr("The payment could not be completed. You can try again.");
      haptics.error();
    }
    // "dismissed" — customer closed the sheet; silently return to the booking.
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

  if (!b) {
    if (loadError) return <ErrorState body="We couldn't load this booking." onRetry={refresh} />;
    return <Loading />;
  }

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
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm }}>
            <Icon name="navigation" size={18} color={colors.primary} />
            <Txt variant="bodyStrong">Live tracking</Txt>
          </View>
          <TrackingMap tracking={track} />
        </Card>
      ) : null}

      {/* Payment */}
      {(assigned || b.status === "completed") && !paid && !awaitingConfirm ? (
        <Button label="Pay now" variant="gradient" icon="payments" onPress={pay} loading={busy} />
      ) : null}
      {awaitingConfirm && !paid ? (
        <Card style={{ borderColor: colors.warning }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="clock" size={18} color={colors.warning} />
            <Txt variant="bodyStrong" color={colors.warning}>Confirming payment…</Txt>
          </View>
          <Txt variant="caption" color={colors.inkSecondary} style={{ marginTop: 4 }}>
            Your payment is being verified securely. This updates automatically.
          </Txt>
        </Card>
      ) : null}
      {paid ? (
        <Card style={{ borderColor: colors.success }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="checkCircle" size={18} color={colors.success} />
            <Txt variant="bodyStrong" color={colors.success}>Payment received</Txt>
          </View>
        </Card>
      ) : null}

      <RazorpayCheckout
        visible={checkoutVisible}
        order={order}
        description={b.service_title}
        onResult={onCheckoutResult}
      />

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
          <Txt variant="h3" style={{ marginBottom: spacing.lg }}>History</Txt>
          <BookingTimeline events={events} />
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
