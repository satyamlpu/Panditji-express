import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { ApiError } from "../../lib/api";
import { usePolling } from "../../hooks";
import { ProtectedActivity, useActivityLock } from "../../lib/updates";
import { bookingsService, geoService } from "../../services";
import { nextStep } from "../../constants";
import {
  startJobTracking,
  stopJobTracking,
  type LocationStatus,
  type TrackingHandle,
} from "../../lib/locationTracking";
import { NavigateMap } from "../../components/NavigateMap";
import { BackgroundLocationDisclosure } from "../../components/BackgroundLocationDisclosure";
import type { Booking } from "../../types";
import {
  Button,
  Card,
  Icon,
  InlineError,
  Loading,
  PriceDisplay,
  StatusIndicator,
  Txt,
  radius,
  spacing,
  useColors,
  haptics,
} from "../../design";

// The lifecycle the partner advances through, shown as a step tracker.
const FLOW = [
  { status: "confirmed", label: "Confirmed" },
  { status: "en_route", label: "On the way" },
  { status: "arrived", label: "Arrived" },
  { status: "in_progress", label: "Puja in progress" },
  { status: "completed", label: "Completed" },
];

// The Android Google Maps key is a client-safe public value. Absent ⇒ the map
// falls back to a placeholder (Navigate link + text ETA still work).
const MAPS_KEY_AVAILABLE = !!process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY;

// How often to ask the backend for a fresh ROAD route (battery/network-reasonable).
const ROUTE_REFRESH_MS = 20_000;

export default function Job() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const [b, setB] = useState<Booking | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [bgTracking, setBgTracking] = useState(false);
  const [locStatus, setLocStatus] = useState<LocationStatus>("idle");
  const [partnerPos, setPartnerPos] = useState<{ lat: number; lng: number } | null>(null);
  const [eta, setEta] = useState<number | null>(null);
  const [routeText, setRouteText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [disclosureVisible, setDisclosureVisible] = useState(false);

  const handleRef = useRef<TrackingHandle | null>(null);
  // Bridges the modal's Allow/Not-now buttons back to the awaiting permission flow.
  const bgConsentResolver = useRef<((v: boolean) => void) | null>(null);
  const confirmBackground = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        bgConsentResolver.current = resolve;
        setDisclosureVisible(true);
      }),
    [],
  );
  const resolveDisclosure = useCallback((allowed: boolean) => {
    setDisclosureVisible(false);
    bgConsentResolver.current?.(allowed);
    bgConsentResolver.current = null;
  }, []);
  const lastRouteAt = useRef(0);

  // Partner navigation, an ongoing puja, and live location sharing are protected
  // activities — defer any update prompt/reload while they are active.
  useActivityLock(ProtectedActivity.Tracking, sharing || bgTracking);
  useActivityLock(ProtectedActivity.Navigation, b?.status === "en_route");
  useActivityLock(ProtectedActivity.Puja, b?.status === "in_progress");
  // Mirror the latest booking into a ref so the GPS-fix callbacks (captured once)
  // always read the current destination without re-subscribing the watcher.
  const bRef = useRef<Booking | null>(null);
  useEffect(() => {
    bRef.current = b;
  }, [b]);

  const refresh = useCallback(async () => {
    try {
      const rows = await bookingsService.list();
      const found = rows.find((x) => x.id === id) ?? null;
      if (!found) setNotFound(true);
      else setB(found);
    } catch {
      /* keep last state */
    }
  }, [id]);

  // Poll this booking every 4s.
  usePolling(refresh, 4000);

  const stopTracking = useCallback(async () => {
    if (handleRef.current) {
      await handleRef.current.stop();
      handleRef.current = null;
    } else {
      await stopJobTracking();
    }
    setBgTracking(false);
  }, []);

  // Always tear tracking down when leaving the screen.
  useEffect(() => {
    return () => {
      void stopJobTracking();
    };
  }, []);

  // Ask the backend for a real road route, throttled. Falls back silently to the
  // straight-line ETA (from the location ping) when no road route is available.
  const maybeFetchRoute = useCallback(async (lat: number, lng: number) => {
    const dest = bRef.current;
    if (!dest) return;
    const now = Date.now();
    if (now - lastRouteAt.current < ROUTE_REFRESH_MS) return;
    lastRouteAt.current = now;
    const route = await geoService.route(
      { lat, lng },
      { lat: dest.dest_lat, lng: dest.dest_lng },
    );
    setRouteText(route ? route.duration_text : null);
  }, []);

  // Every real GPS fix: show the partner marker, POST to the backend (which
  // returns the customer-facing ETA), and refresh the road route.
  const onFix = useCallback(
    async (fix: { lat: number; lng: number; accuracyM: number | null }) => {
      setPartnerPos({ lat: fix.lat, lng: fix.lng });
      try {
        const r = await bookingsService.pingLocation(fix.lat, fix.lng, fix.accuracyM ?? 20);
        setEta(r.eta_minutes);
      } catch {
        // Backend allows location only during an active booking; ignore otherwise.
      }
      void maybeFetchRoute(fix.lat, fix.lng);
    },
    [maybeFetchRoute],
  );

  const onStatus = useCallback(
    (s: LocationStatus) => {
      setLocStatus(s);
      // Hard failures: reflect "not sharing" and tear down so the UI is honest.
      if (s === "denied" || s === "services-off" || s === "error" || s === "unsupported") {
        setSharing(false);
        void stopTracking();
      }
    },
    [stopTracking],
  );

  async function toggleShare() {
    if (sharing) {
      await stopTracking();
      setSharing(false);
      setLocStatus("idle");
      setPartnerPos(null);
      return;
    }
    haptics.select();
    setSharing(true);
    setLocStatus("requesting");
    lastRouteAt.current = 0;
    const handle = await startJobTracking({ onFix, onStatus, confirmBackground });
    handleRef.current = handle;
    setBgTracking(handle.background);
  }

  async function advance(to: string) {
    setBusy(true);
    setErr(null);
    try {
      const updated = await bookingsService.advance(id, to);
      setB(updated);
      haptics.success();
      // Stop sharing the moment the job ends.
      if (to === "completed") {
        await stopTracking();
        setSharing(false);
        setLocStatus("idle");
        setPartnerPos(null);
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  if (notFound) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", padding: spacing.xxl }}>
        <Icon name="search" size={34} color={colors.inkMuted} />
        <Txt variant="h3" style={{ marginTop: spacing.md }}>
          Booking not found
        </Txt>
        <View style={{ height: spacing.lg, alignSelf: "stretch" }} />
        <Button label="Back to home" variant="outline" onPress={() => router.replace("/(tabs)")} />
      </View>
    );
  }
  if (!b) return <Loading />;

  const step = nextStep(b.status);
  const done = b.status === "completed";
  const currentIdx = FLOW.findIndex((f) => f.status === b.status);
  const hint = STATUS_HINT[locStatus];
  const etaText = routeText
    ? `${routeText} by road`
    : eta != null
      ? `~${eta} min`
      : null;

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.huge, gap: spacing.md }}>
      <BackgroundLocationDisclosure
        visible={disclosureVisible}
        onAllow={() => resolveDisclosure(true)}
        onDeny={() => resolveDisclosure(false)}
      />
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm }}>
          <Txt variant="h2" style={{ flex: 1 }}>
            {b.service_title}
          </Txt>
          <StatusIndicator status={b.status} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm }}>
          <PriceDisplay value={b.price_display} size="sm" />
          <Txt variant="caption" color={colors.inkMuted}>· {b.code}</Txt>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Icon name="location" size={16} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Txt variant="bodyStrong">{b.address_line}</Txt>
            {b.landmark ? (
              <Txt variant="caption" color={colors.inkSecondary}>
                Near {b.landmark}
              </Txt>
            ) : null}
          </View>
        </View>
      </Card>

      {/* Navigate-to-customer map + ETA (hidden once the job is done) */}
      {!done ? (
        <Card>
          <Txt variant="label" color={colors.inkSecondary} style={{ marginBottom: spacing.md }}>
            NAVIGATE TO CUSTOMER
          </Txt>
          <NavigateMap
            partner={partnerPos}
            destination={{ lat: b.dest_lat, lng: b.dest_lng }}
            destinationLabel={b.landmark ? `${b.address_line} (Near ${b.landmark})` : b.address_line}
            etaText={etaText}
            mapsKeyAvailable={MAPS_KEY_AVAILABLE}
          />
        </Card>
      ) : null}

      {/* Lifecycle tracker */}
      <Card>
        <Txt variant="label" color={colors.inkSecondary} style={{ marginBottom: spacing.md }}>
          PUJA PROGRESS
        </Txt>
        {FLOW.map((f, i) => {
          const reached = currentIdx >= i && currentIdx !== -1;
          const isCurrent = currentIdx === i;
          return (
            <View key={f.status} style={{ flexDirection: "row", gap: spacing.md }}>
              <View style={{ alignItems: "center" }}>
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: reached ? colors.primarySolid : colors.surfaceAlt,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: isCurrent ? 2 : 0,
                    borderColor: colors.accent,
                  }}
                >
                  {reached ? <Icon name="check" size={13} color={colors.onPrimary} /> : null}
                </View>
                {i < FLOW.length - 1 ? (
                  <View style={{ width: 2, flex: 1, minHeight: 18, backgroundColor: reached && currentIdx > i ? colors.primarySolid : colors.border, marginVertical: 2 }} />
                ) : null}
              </View>
              <Txt
                variant={isCurrent ? "bodyStrong" : "callout"}
                color={reached ? colors.ink : colors.inkMuted}
                style={{ paddingBottom: i < FLOW.length - 1 ? spacing.md : 0, paddingTop: 1 }}
              >
                {f.label}
              </Txt>
            </View>
          );
        })}
      </Card>

      {/* Live location sharing (real device GPS) */}
      {!done ? (
        <Card style={{ borderColor: sharing && locStatus === "tracking" ? colors.success : colors.border, borderWidth: sharing && locStatus === "tracking" ? 1.5 : 1 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon
                  name="navigation"
                  size={16}
                  color={sharing && locStatus === "tracking" ? colors.success : colors.inkSecondary}
                />
                <Txt variant="bodyStrong">{sharing ? "Sharing live location" : "Share live location"}</Txt>
              </View>
              <Txt variant="caption" color={hint ? hint.color(colors) : colors.inkSecondary} style={{ marginTop: 3 }}>
                {sharing
                  ? hint
                    ? hint.text
                    : "Updating the customer's live tracking…"
                  : "Shares your real GPS location so the customer can track your arrival. Stops automatically when the puja is complete."}
              </Txt>
              {sharing && bgTracking ? (
                <Txt variant="micro" color={colors.inkMuted} style={{ marginTop: 4 }}>
                  Background updates on · continues while you navigate
                </Txt>
              ) : null}
            </View>
            <View style={{ width: 110 }}>
              <Button label={sharing ? "Stop" : "Start"} variant={sharing ? "danger" : "primary"} size="sm" onPress={toggleShare} />
            </View>
          </View>
        </Card>
      ) : null}

      {err ? <InlineError message={err} /> : null}

      {/* Advance / completion */}
      {step ? (
        <Button label={step.label} variant="gradient" iconRight="forward" onPress={() => advance(step.to)} loading={busy} />
      ) : done ? (
        <Card style={{ borderColor: colors.success, borderWidth: 1.5, alignItems: "center" }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.successTint, alignItems: "center", justifyContent: "center" }}>
            <Icon name="checkCircle" size={30} color={colors.success} />
          </View>
          <Txt variant="h3" style={{ marginTop: spacing.md }}>
            Puja completed
          </Txt>
          <Txt variant="callout" color={colors.inkSecondary} style={{ textAlign: "center", marginTop: 4 }}>
            Great work! The earning has been added to your account.
          </Txt>
          <View style={{ height: spacing.lg, alignSelf: "stretch" }} />
          <View style={{ alignSelf: "stretch" }}>
            <Button label="Back to home" onPress={() => router.replace("/(tabs)")} />
          </View>
        </Card>
      ) : (
        <Txt variant="callout" color={colors.inkSecondary} style={{ textAlign: "center" }}>
          This booking is {b.status.replace(/_/g, " ")}.
        </Txt>
      )}

      {!done ? (
        <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.md }}>
          <Txt variant="caption" color={colors.inkSecondary}>
            Advance each step as you go so the customer stays updated: On the way → Arrived → Puja in progress → Completed.
          </Txt>
        </View>
      ) : null}
    </ScrollView>
  );
}

// Human, honest copy for each location state (explicit about permission/GPS).
type Hint = { text: string; color: (c: ReturnType<typeof useColors>) => string };
const STATUS_HINT: Partial<Record<LocationStatus, Hint>> = {
  requesting: { text: "Getting your location…", color: (c) => c.inkSecondary },
  tracking: { text: "Sharing live location · the customer sees your ETA.", color: (c) => c.success },
  "low-accuracy": {
    text: "GPS signal is weak — your location may be approximate.",
    color: (c) => c.warning,
  },
  stale: { text: "Lost GPS signal — trying to reconnect…", color: (c) => c.warning },
  "services-off": {
    text: "Turn on location services (GPS) to share your position.",
    color: (c) => c.error,
  },
  denied: {
    text: "Location permission denied. Enable it in Settings to share your arrival.",
    color: (c) => c.error,
  },
  unsupported: { text: "Live GPS sharing isn't available here.", color: (c) => c.inkSecondary },
  error: { text: "Couldn't access your location. Please try again.", color: (c) => c.error },
};
