import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { ApiError } from "../../lib/api";
import { SAMAGRI, pujaImage } from "../../lib/catalog";
import { FALLBACK_COORD, getCurrentCoord, type Coord } from "../../lib/location";
import { useResource } from "../../hooks";
import { ProtectedActivity, useActivityLock } from "../../lib/updates";
import { PriceBreakdown, AddressPicker, LocationMapPicker } from "../../components";
import { addressesService, bookingsService, discoveryService, geoService } from "../../services";
import type { Address, NearbyPandit, Service } from "../../types";
import {
  AddToggle,
  Button,
  Card,
  CatalogMedia,
  ErrorState,
  FormInput,
  Icon,
  InlineError,
  Loading,
  PanditCard,
  PriceDisplay,
  SectionHeader,
  Txt,
  elevation,
  radius,
  spacing,
  useColors,
  haptics,
} from "../../design";

type Mode = "immediate" | "scheduled";

function nextDays(n: number) {
  const out: { label: string; date: Date }[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
    out.push({ label, date: d });
  }
  return out;
}
const SLOTS = [
  { key: "morning", label: "Morning", hour: 8 },
  { key: "midday", label: "Midday", hour: 12 },
  { key: "evening", label: "Evening", hour: 18 },
];

export default function BookScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const colors = useColors();
  // Booking creation is a protected activity — defer any update prompt/reload.
  useActivityLock(ProtectedActivity.Booking, true);

  // The service being booked — errors surface a retry instead of spinning forever.
  const {
    data: service,
    error: serviceError,
    reload: reloadService,
  } = useResource<Service>(async () => {
    const list = await discoveryService.listServices();
    const found = list.find((s) => s.slug === slug);
    if (!found) throw new Error("Service not found");
    return found;
  });

  const [selectedAddr, setSelectedAddr] = useState<Address | null>(null);
  const [freeAddress, setFreeAddress] = useState("");
  // Real device coordinates for the free-text ("new location") path. Replaces the
  // neutral regional fallback once GPS or a map pin provides a precise point.
  const [freeCoord, setFreeCoord] = useState<Coord | null>(null);
  const [pinLabel, setPinLabel] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState<string | null>(null);
  const [samagri, setSamagri] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("immediate");
  const [dayIdx, setDayIdx] = useState(0);
  const [slotKey, setSlotKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pandits, setPandits] = useState<NearbyPandit[] | null>(null);
  // When set, the customer has chosen a specific pandit; dispatch offers them
  // first and falls back to nearest-first if they decline.
  const [selectedPandit, setSelectedPandit] = useState<string | null>(null);

  // The customer's real saved addresses — the puja location comes from these.
  // The first saved address is pre-selected once loaded.
  const { data: addresses } = useResource<Address[]>(
    () => addressesService.list(),
    (list) => {
      if (list.length) setSelectedAddr(list[0]);
    },
  );

  const days = useMemo(() => nextDays(5), []);

  const hasSaved = (addresses?.length ?? 0) > 0;
  // The address line is the typed text, or the reverse-geocoded pin label when the
  // customer only dropped a pin. Coordinates prefer a real point (saved address →
  // detected GPS / map pin), falling back to the neutral regional coord only for
  // the nearby query before any real location exists.
  const addressLine = selectedAddr ? selectedAddr.line : freeAddress.trim() || (pinLabel ?? "");
  const coord = selectedAddr
    ? { lat: selectedAddr.lat, lng: selectedAddr.lng }
    : freeCoord ?? FALLBACK_COORD;

  // Detect the device location once when the free-text path is active and we have
  // no precise point yet. Fully graceful: denial/blocked/unavailable just leaves
  // the typed-address flow working.
  async function detectLocation() {
    setLocating(true);
    setLocNote(null);
    const res = await getCurrentCoord();
    if (res.ok) {
      setFreeCoord(res.coord);
      const label = await geoService.labelForCoord(res.coord.lat, res.coord.lng);
      if (label) {
        setPinLabel(label);
        if (!freeAddress.trim()) setFreeAddress(label);
      }
    } else {
      setLocNote(
        res.reason === "blocked"
          ? "Location is turned off for this app. Enable it in Settings, or type your address."
          : res.reason === "denied"
            ? "No problem — type your address, or allow location to auto-fill it."
            : "Couldn't detect your location. Please type your address.",
      );
    }
    setLocating(false);
  }

  // Auto-detect the device location once the free-text path is active (no saved
  // address) and we have no precise point yet. State is only set after the async
  // lookup resolves, and every failure degrades to the typed-address flow.
  useEffect(() => {
    if (hasSaved || !addresses || freeCoord) return;
    let active = true;
    (async () => {
      const res = await getCurrentCoord();
      if (!active) return;
      if (res.ok) {
        setFreeCoord(res.coord);
        const label = await geoService.labelForCoord(res.coord.lat, res.coord.lng);
        if (active && label) {
          setPinLabel(label);
          setFreeAddress((cur) => (cur.trim() ? cur : label));
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [hasSaved, addresses, freeCoord]);

  // Keep the pin label fresh as the customer drags the map pin.
  async function onPinMove(c: Coord) {
    setFreeCoord(c);
    const label = await geoService.labelForCoord(c.lat, c.lng);
    setPinLabel(label);
    if (label && !freeAddress.trim()) setFreeAddress(label);
  }

  // Live nearby availability around the chosen location. Keeps the previous
  // list visible while re-fetching when the chosen address changes.
  useEffect(() => {
    let active = true;
    discoveryService
      .nearbyPandits(slug, coord.lat, coord.lng)
      .then((list) => active && setPandits(list))
      .catch(() => active && setPandits([]));
    return () => {
      active = false;
    };
  }, [slug, coord.lat, coord.lng]);

  function toggleSamagri(key: string) {
    haptics.select();
    setSamagri((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  }

  function scheduledAt(): string | null {
    if (mode !== "scheduled" || slotKey == null) return null;
    const slot = SLOTS.find((s) => s.key === slotKey)!;
    const d = new Date(days[dayIdx].date);
    d.setHours(slot.hour, 0, 0, 0);
    return d.toISOString();
  }

  async function book() {
    if (!addressLine) {
      setError("Add the address where the puja will take place.");
      haptics.warning();
      return;
    }
    if (mode === "scheduled" && slotKey == null) {
      setError("Pick a date and time for your scheduled puja.");
      haptics.warning();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const b = await bookingsService.create({
        service_slug: slug,
        mode,
        scheduled_at: scheduledAt(),
        address_line: addressLine,
        lat: coord.lat,
        lng: coord.lng,
        ...(selectedPandit ? { preferred_pandit_id: selectedPandit } : {}),
      });
      haptics.success();
      router.replace(`/booking/${b.id}`);
    } catch (e) {
      haptics.error();
      setError(e instanceof ApiError ? e.message : "Could not create booking");
    } finally {
      setBusy(false);
    }
  }

  if (!service) {
    if (serviceError) return <ErrorState body="We couldn't load this puja." onRetry={reloadService} />;
    return <Loading />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        {/* Service summary */}
        <Card>
          <View style={{ flexDirection: "row", gap: spacing.md, alignItems: "center" }}>
            <CatalogMedia
              source={service.thumbnail?.url ? { uri: service.thumbnail.url } : pujaImage(service.slug)}
              size={68}
              icon="blessing"
            />
            <View style={{ flex: 1 }}>
              <Txt variant="bodyStrong" numberOfLines={2}>
                {service.title}
              </Txt>
              {service.duration_label ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
                  <Icon name="clock" size={13} color={colors.inkMuted} />
                  <Txt variant="caption" color={colors.inkSecondary}>
                    {service.duration_label}
                  </Txt>
                </View>
              ) : null}
              <View style={{ marginTop: 6 }}>
                <PriceDisplay value={service.price_display} />
              </View>
            </View>
          </View>
        </Card>

        {/* When — mode toggle */}
        <View style={{ flexDirection: "row", backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 4 }}>
          {(["immediate", "scheduled"] as Mode[]).map((m) => {
            const on = mode === m;
            return (
              <Pressable
                key={m}
                onPress={() => {
                  haptics.select();
                  setMode(m);
                }}
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingVertical: 10,
                  borderRadius: radius.sm,
                  backgroundColor: on ? colors.surface : "transparent",
                  ...(on ? elevation.e1 : {}),
                }}
              >
                <Icon name={m === "immediate" ? "havan" : "schedule"} size={16} color={on ? colors.primary : colors.inkSecondary} />
                <Txt variant="label" color={on ? colors.primary : colors.inkSecondary}>
                  {m === "immediate" ? "Book now" : "Schedule"}
                </Txt>
              </Pressable>
            );
          })}
        </View>

        {mode === "immediate" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.primaryTint, borderRadius: radius.md, padding: spacing.md }}>
            <Icon name="verified" size={18} color={colors.primary} />
            <Txt variant="callout" color={colors.primary} style={{ flex: 1 }}>
              We&apos;ll match the nearest available verified Panditji after you confirm.
            </Txt>
          </View>
        ) : (
          <Card>
            <Txt variant="label" color={colors.inkSecondary} style={{ marginBottom: spacing.sm }}>
              Choose a day
            </Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
              {days.map((d, i) => {
                const on = dayIdx === i;
                return (
                  <Pressable
                    key={i}
                    onPress={() => {
                      haptics.select();
                      setDayIdx(i);
                    }}
                    style={{
                      paddingHorizontal: spacing.lg,
                      paddingVertical: spacing.sm,
                      borderRadius: radius.pill,
                      borderWidth: 1.5,
                      borderColor: on ? colors.primary : colors.border,
                      backgroundColor: on ? colors.primaryTint : colors.surface,
                      marginRight: spacing.sm,
                    }}
                  >
                    <Txt variant="label" color={on ? colors.primary : colors.inkSecondary}>
                      {d.label}
                    </Txt>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Txt variant="label" color={colors.inkSecondary} style={{ marginBottom: spacing.sm }}>
              Preferred time
            </Txt>
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              {SLOTS.map((s) => {
                const on = slotKey === s.key;
                return (
                  <Pressable
                    key={s.key}
                    onPress={() => {
                      haptics.select();
                      setSlotKey(s.key);
                    }}
                    style={{
                      flex: 1,
                      alignItems: "center",
                      paddingVertical: spacing.md,
                      borderRadius: radius.md,
                      borderWidth: 1.5,
                      borderColor: on ? colors.primary : colors.border,
                      backgroundColor: on ? colors.primaryTint : colors.surface,
                    }}
                  >
                    <Txt variant="label" color={on ? colors.primary : colors.inkSecondary}>
                      {s.label}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </Card>
        )}

        {/* Where — real saved address, or a free-text line when none saved yet */}
        <View>
          <SectionHeader
            title="Puja location"
            actionLabel={hasSaved ? "Manage" : undefined}
            onAction={hasSaved ? () => router.push("/addresses") : undefined}
          />
          {hasSaved && addresses ? (
            <AddressPicker
              addresses={addresses}
              selectedId={selectedAddr?.id ?? null}
              onSelect={setSelectedAddr}
            />
          ) : (
            <Card>
              <FormInput
                label="Address"
                icon="location"
                value={freeAddress}
                onChangeText={setFreeAddress}
                placeholder="House / street / area"
              />
              <Pressable
                onPress={detectLocation}
                disabled={locating}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: spacing.sm, opacity: locating ? 0.5 : 1 }}
              >
                <Icon name="navigation" size={14} color={colors.primary} />
                <Txt variant="caption" color={colors.primary}>
                  {locating ? "Detecting your location…" : "Use my current location"}
                </Txt>
              </Pressable>
              {locNote ? (
                <Txt variant="caption" color={colors.inkMuted} style={{ marginBottom: spacing.sm }}>
                  {locNote}
                </Txt>
              ) : null}
              <View style={{ marginBottom: spacing.sm }}>
                <LocationMapPicker value={coord} onChange={onPinMove} label={pinLabel} height={180} />
              </View>
              <Pressable
                onPress={() => router.push("/addresses")}
                style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Icon name="add" size={14} color={colors.primary} />
                <Txt variant="caption" color={colors.primary}>
                  Save an address for faster booking next time
                </Txt>
              </Pressable>
            </Card>
          )}
        </View>

        {/* Who — available Panditjis near the chosen location (real discovery) */}
        <View>
          <SectionHeader title="Available near you" />
          {pandits !== null && pandits.length > 0 ? (
            <Txt variant="caption" color={colors.inkSecondary} style={{ marginBottom: spacing.sm }}>
              Tap a Panditji to request them specifically, or we&apos;ll match the nearest.
            </Txt>
          ) : null}
          {pandits === null ? (
            <Card>
              <Txt variant="callout" color={colors.inkSecondary}>
                Checking who&apos;s available…
              </Txt>
            </Card>
          ) : pandits.length > 0 ? (
            <View style={{ gap: spacing.md }}>
              {pandits.slice(0, 3).map((p) => (
                <PanditCard
                  key={p.id}
                  name={p.name}
                  languages={p.languages}
                  distanceKm={p.distance_km}
                  etaMinutes={p.eta_minutes}
                  ratingAvg={p.rating_avg}
                  ratingCount={p.rating_count}
                  selected={selectedPandit === p.id}
                  onPress={() => {
                    haptics.select();
                    setSelectedPandit((cur) => (cur === p.id ? null : p.id));
                  }}
                />
              ))}
            </View>
          ) : (
            <Card>
              <Txt variant="callout" color={colors.inkSecondary}>
                No Panditji is online near this location right now — you can still place the request and we&apos;ll
                notify nearby Panditjis.
              </Txt>
            </Card>
          )}
        </View>

        {/* Samagri */}
        <View>
          <SectionHeader title="Add samagri (optional)" />
          <Txt variant="caption" color={colors.inkSecondary} style={{ marginBottom: spacing.md }}>
            Arranged by your Panditji and paid directly to them — a preference, not a charge.
          </Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -spacing.lg, paddingHorizontal: spacing.lg }}>
            {SAMAGRI.map((s) => (
              <View
                key={s.key}
                style={{
                  width: 128,
                  backgroundColor: colors.surface,
                  borderRadius: radius.lg,
                  borderWidth: 1,
                  borderColor: colors.border,
                  padding: spacing.md,
                  marginRight: spacing.md,
                  gap: 6,
                }}
              >
                <View style={{ height: 72, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt, alignItems: "center", justifyContent: "center" }}>
                  <Image source={s.img} contentFit="contain" style={{ width: 64, height: 64 }} />
                </View>
                <Txt variant="callout" numberOfLines={1}>
                  {s.name}
                </Txt>
                <Txt variant="caption" color={colors.inkMuted} numberOfLines={1}>
                  {s.meta}
                </Txt>
                <AddToggle added={samagri.includes(s.key)} onPress={() => toggleSamagri(s.key)} />
              </View>
            ))}
          </ScrollView>
        </View>

        {/* Price — honest, itemised breakdown */}
        <View>
          <SectionHeader title="Price summary" />
          <Card>
            <PriceBreakdown price={service.price_display} samagriCount={samagri.length} />
          </Card>
        </View>

        {/* Cancellation policy — transparent */}
        <Card>
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Icon name="shield" size={18} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Txt variant="bodyStrong">Free cancellation</Txt>
              <Txt variant="caption" color={colors.inkSecondary} style={{ marginTop: 2 }}>
                Cancel any time before a Panditji is assigned at no charge. Payment is collected only after the puja.
              </Txt>
            </View>
          </View>
        </Card>

        {error ? <InlineError message={error} /> : null}
      </ScrollView>

      {/* Bottom bar */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.md,
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.md,
          paddingBottom: spacing.xl,
        }}
      >
        <View style={{ flex: 1 }}>
          <Txt variant="caption" color={colors.inkSecondary}>
            {mode === "scheduled" ? "Scheduled puja" : "Estimated total"}
          </Txt>
          <PriceDisplay value={service.price_display} size="lg" />
        </View>
        <Button
          label={busy ? "Placing…" : mode === "scheduled" ? "Schedule puja" : "Find a Panditji"}
          variant="gradient"
          iconRight="forward"
          onPress={book}
          loading={busy}
          disabled={!addressLine}
          full={false}
          style={{ flexShrink: 0 }}
        />
      </View>
    </View>
  );
}
