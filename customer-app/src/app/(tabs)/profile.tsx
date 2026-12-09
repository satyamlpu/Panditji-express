import { router } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "../../lib/api";
import { CheckForUpdatesCard } from "../../components/updates/CheckForUpdates";
import { useAuth } from "../../lib/auth";
import { useI18n, type Locale } from "../../lib/i18n";
import { useResource } from "../../hooks";
import { profileService } from "../../services";
import {
  AppHeader,
  Avatar,
  Button,
  Card,
  FormInput,
  Icon,
  InlineError,
  Loading,
  ErrorState,
  PressableScale,
  SectionHeader,
  TAB_BAR_SPACE,
  ThemeSelector,
  Txt,
  spacing,
  radius,
  useColors,
  useStatusBarStyle,
  haptics,
  type IconName,
} from "../../design";

export default function Profile() {
  const { signOut } = useAuth();
  const colors = useColors();
  const { t } = useI18n();
  useStatusBarStyle("dark");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // In-app account deletion (Play Store policy): confirm → authenticated erase
  // on the backend → sign out. Active bookings block deletion with a 409.
  const onDeleteAccount = () => {
    Alert.alert(t("deleteAccountTitle"), t("deleteAccountBody"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("deleteAccountConfirm"),
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            await profileService.deleteAccount();
            await signOut();
            router.replace("/login");
          } catch (e) {
            setDeleting(false);
            const msg =
              e instanceof ApiError && e.code === "active_bookings"
                ? t("deleteAccountActiveBookings")
                : t("deleteAccountError");
            Alert.alert(t("deleteAccount"), msg);
          }
        },
      },
    ]);
  };

  // Seed the editable form from each freshly loaded profile.
  const { data: me, error: loadError, reload: loadProfile, setData: setMe } = useResource(
    () => profileService.get(),
    (m) => {
      setName(m.name ?? "");
      setLanguage(m.language ?? "");
    },
  );

  if (!me) {
    if (loadError) return <ErrorState body="Could not load your profile." onRetry={loadProfile} />;
    return <Loading />;
  }

  const dirty = name !== (me.name ?? "") || language !== (me.language ?? "");

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await profileService.update({
        name: name.trim() || null,
        language: language.trim() || null,
      });
      setMe(updated);
      setName(updated.name ?? "");
      setLanguage(updated.language ?? "");
      setSaved(true);
      haptics.success();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("couldNotSave"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surface }}>
        <AppHeader title={t("profile")} />
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.md }}>
        {/* Identity */}
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
            <Avatar name={me.name} size={56} />
            <View style={{ flex: 1 }}>
              <Txt variant="h3">{me.name || t("addYourName")}</Txt>
              <Txt variant="callout" color={colors.inkSecondary}>
                {me.phone}
              </Txt>
            </View>
          </View>
        </Card>

        {/* Editable details */}
        <Card>
          <SectionHeader title={t("yourDetails")} />
          <FormInput
            label={t("name")}
            icon="profile"
            value={name}
            onChangeText={(v) => {
              setName(v);
              setSaved(false);
            }}
            placeholder={t("namePlaceholder")}
          />
          <FormInput
            label={t("preferredLanguage")}
            icon="language"
            value={language}
            onChangeText={(v) => {
              setLanguage(v);
              setSaved(false);
            }}
            placeholder={t("hindi")}
          />
          {error ? <View style={{ marginBottom: spacing.md }}><InlineError message={error} /></View> : null}
          {saved ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: spacing.md }}>
              <Icon name="checkCircle" size={16} color={colors.success} />
              <Txt variant="callout" color={colors.success}>
                {t("changesSaved")}
              </Txt>
            </View>
          ) : null}
          <Button label={saving ? t("saving") : t("saveChanges")} onPress={save} loading={saving} disabled={!dirty} />
        </Card>

        {/* Appearance — Light / Dark / System (persisted, applies instantly) */}
        <Card>
          <SectionHeader title={t("appearance")} />
          <ThemeSelector />
          <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: spacing.md }}>
            {t("appearanceHint")}
          </Txt>
        </Card>

        {/* Language — Hindi-first */}
        <Card>
          <SectionHeader title={t("language")} />
          <LanguageSelector />
          <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: spacing.md }}>
            {t("languageHint")}
          </Txt>
        </Card>

        {/* Links */}
        <Card padded={false}>
          <LinkRow icon="location" label={t("savedAddresses")} onPress={() => router.push("/addresses")} first />
          <LinkRow icon="support" label={t("helpSupport")} onPress={() => router.push("/support")} />
          <LinkRow icon="alerts" label={t("notifications")} onPress={() => router.push("/(tabs)/notifications")} />
        </Card>

        {/* About & app updates */}
        <CheckForUpdatesCard />

        <Button
          label={t("signOut")}
          variant="outline"
          icon="signout"
          onPress={async () => {
            await signOut();
            router.replace("/login");
          }}
        />
        <Button
          label={t("deleteAccount")}
          variant="ghost"
          icon="warning"
          loading={deleting}
          disabled={deleting}
          onPress={onDeleteAccount}
          style={{ marginTop: spacing.xs }}
        />
        <Txt variant="caption" color={colors.inkMuted} style={{ textAlign: "center", marginTop: spacing.sm }}>
          Pandit Ji Express · Customer app
        </Txt>
      </ScrollView>
    </View>
  );
}

/** Two-way Hindi / English segmented control, wired to the persisted locale. */
function LanguageSelector() {
  const colors = useColors();
  const { locale, setLocale, t } = useI18n();
  const OPTIONS: { key: Locale; label: string }[] = [
    { key: "hi", label: t("hindi") },
    { key: "en", label: t("english") },
  ];
  return (
    <View
      accessibilityRole="radiogroup"
      style={{
        flexDirection: "row",
        backgroundColor: colors.surfaceAlt,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        padding: 4,
        gap: 4,
      }}
    >
      {OPTIONS.map((o) => {
        const active = locale === o.key;
        return (
          <PressableScale
            key={o.key}
            haptic="select"
            scaleTo={0.97}
            onPress={() => setLocale(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={o.label}
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radius.pill,
              backgroundColor: active ? colors.primary : "transparent",
            }}
          >
            <Txt variant="label" color={active ? colors.onPrimary : colors.inkSecondary}>
              {o.label}
            </Txt>
          </PressableScale>
        );
      })}
    </View>
  );
}

function LinkRow({
  icon,
  label,
  onPress,
  first,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  first?: boolean;
}) {
  const colors = useColors();
  return (
    <PressableScale
      onPress={onPress}
      haptic="select"
      scaleTo={0.99}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        borderRadius: radius.lg,
      }}
    >
      <Icon name={icon} size={20} color={colors.primary} />
      <Txt variant="bodyStrong" style={{ flex: 1 }}>
        {label}
      </Txt>
      <Icon name="chevron" size={18} color={colors.inkMuted} />
    </PressableScale>
  );
}
