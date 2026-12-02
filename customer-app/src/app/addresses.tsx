import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { ApiError } from "../lib/api";
import { FALLBACK_COORD, getCurrentCoord, type Coord } from "../lib/location";
import { useResource } from "../hooks";
import { addressesService, geoService } from "../services";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FormInput,
  Icon,
  InlineError,
  Loading,
  SectionHeader,
  Txt,
  spacing,
  useColors,
  haptics,
} from "../design";

export default function Addresses() {
  const colors = useColors();
  const { data: items, error: loadError, reload: load, setData: setItems } = useResource(() => addressesService.list());
  const [label, setLabel] = useState("");
  const [line, setLine] = useState("");
  const [landmark, setLandmark] = useState("");
  const [coord, setCoord] = useState<Coord | null>(null);
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const detect = async () => {
    setLocating(true);
    setLocNote(null);
    const res = await getCurrentCoord();
    if (res.ok) {
      setCoord(res.coord);
      const label = await geoService.labelForCoord(res.coord.lat, res.coord.lng);
      if (label) {
        setLocNote(`Pinned: ${label}`);
        if (line.trim().length < 3) setLine(label);
      } else {
        setLocNote("Location pinned to this address.");
      }
    } else {
      setLocNote(
        res.reason === "blocked"
          ? "Location is off for this app — enable it in Settings, or just type the address."
          : res.reason === "denied"
            ? "Allow location to pin this address, or type it below."
            : "Couldn't detect your location — please type the address.",
      );
    }
    setLocating(false);
  };

  const add = async () => {
    if (line.trim().length < 3) {
      setFormError("Enter a valid address line.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const created = await addressesService.create({
        label: label.trim() || null,
        line: line.trim(),
        landmark: landmark.trim() || null,
        instructions: null,
        lat: coord?.lat ?? FALLBACK_COORD.lat,
        lng: coord?.lng ?? FALLBACK_COORD.lng,
      });
      setItems((prev) => [...(prev ?? []), created]);
      setLabel("");
      setLine("");
      setLandmark("");
      setCoord(null);
      setLocNote(null);
      haptics.success();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : "Could not save this address.");
    } finally {
      setSaving(false);
    }
  };

  if (!items) {
    if (loadError) return <ErrorState body="Could not load your addresses." onRetry={load} />;
    return <Loading />;
  }

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
      <Card>
        <SectionHeader title="Add an address" />
        <FormInput label="Label (optional)" icon="home" value={label} onChangeText={setLabel} placeholder="Home, Office…" />
        <FormInput label="Address line" icon="location" value={line} onChangeText={setLine} placeholder="House, street, area" />
        <FormInput label="Landmark (optional)" value={landmark} onChangeText={setLandmark} placeholder="Near…" />
        <Pressable
          onPress={detect}
          disabled={locating}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: spacing.md, opacity: locating ? 0.5 : 1 }}
        >
          <Icon name="navigation" size={14} color={colors.primary} />
          <Txt variant="caption" color={colors.primary}>
            {locating ? "Detecting your location…" : "Use my current location"}
          </Txt>
        </Pressable>
        {formError ? <View style={{ marginBottom: spacing.md }}><InlineError message={formError} /></View> : null}
        <Button label={saving ? "Saving…" : "Save address"} onPress={add} loading={saving} />
        {locNote ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm }}>
            <Icon name="location" size={13} color={coord ? colors.success : colors.inkMuted} />
            <Txt variant="caption" color={coord ? colors.inkSecondary : colors.inkMuted} style={{ flex: 1 }}>
              {locNote}
            </Txt>
          </View>
        ) : null}
      </Card>

      {items.length === 0 ? (
        <EmptyState icon="location" title="No saved addresses" body="Add one above to speed up your next booking." />
      ) : (
        items.map((a) => (
          <Card key={a.id}>
            <View style={{ flexDirection: "row", gap: spacing.md }}>
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primaryTint, alignItems: "center", justifyContent: "center" }}>
                <Icon name="location" size={18} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong">{a.label ?? "Address"}</Txt>
                <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 2 }}>
                  {a.line}
                </Txt>
                {a.landmark ? (
                  <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 2 }}>
                    Near {a.landmark}
                  </Txt>
                ) : null}
              </View>
            </View>
          </Card>
        ))
      )}
    </ScrollView>
  );
}
