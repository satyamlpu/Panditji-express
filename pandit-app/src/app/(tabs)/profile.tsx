import { router } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, ScrollView, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { CheckForUpdatesCard } from "../../components/updates/CheckForUpdates";
import { isOfferSoundEnabled, setOfferSoundEnabled, subscribeOfferSound } from "../../lib/soundPrefs";
import { useResource } from "../../hooks";
import { partnerService } from "../../services";
import {
  AppHeader,
  Avatar,
  Button,
  Card,
  Chip,
  Icon,
  Loading,
  PressableScale,
  Rating,
  SectionHeader,
  StatusIndicator,
  TAB_BAR_SPACE,
  ThemeSelector,
  Txt,
  WrapRow,
  radius,
  spacing,
  useColors,
  useStatusBarStyle,
  type IconName,
} from "../../design";

export default function Profile() {
  const { signOut } = useAuth();
  const colors = useColors();
  const { t, locale, setLocale } = useI18n();
  useStatusBarStyle("dark");
  const { data: me } = useResource(() => partnerService.profile());

  // Persisted "Incoming booking sound" preference. Mirrors the module cache so
  // the toggle and the audio seam always agree.
  const [soundOn, setSoundOn] = useState(isOfferSoundEnabled());
  useEffect(() => subscribeOfferSound(setSoundOn), []);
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
            await partnerService.deleteAccount();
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

  if (!me) return <Loading />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.surface }}>
        <AppHeader title="Profile" />
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: TAB_BAR_SPACE, gap: spacing.md }}>
        {/* Identity */}
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
            <Avatar name={me.name} size={56} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                <Txt variant="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {me.name ?? "Partner"}
                </Txt>
                <StatusIndicator status={me.status} />
              </View>
              <Txt variant="callout" color={colors.inkSecondary} style={{ marginTop: 2 }}>
                {me.phone}
              </Txt>
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: spacing.md, marginTop: spacing.lg }}>
            <Stat label="Rating">
              <Rating value={me.rating_avg} count={me.rating_count} size={15} />
            </Stat>
            <Stat label="Reviews">
              <Txt variant="h3">{me.rating_count}</Txt>
            </Stat>
            <Stat label="Radius">
              <Txt variant="h3">{me.service_radius_km} km</Txt>
            </Stat>
          </View>
        </Card>

        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="location" size={16} color={colors.primary} />
            <Txt variant="bodyStrong">{me.city ?? "—"}</Txt>
          </View>
        </Card>

        <View>
          <SectionHeader title="Languages" />
          {me.languages?.length ? (
            <WrapRow>
              {me.languages.map((l) => (
                <Chip key={l} label={l} selected />
              ))}
            </WrapRow>
          ) : (
            <Txt variant="callout" color={colors.inkSecondary}>
              No languages listed.
            </Txt>
          )}
        </View>

        <View>
          <SectionHeader title="Pujas you offer" />
          {me.capabilities.length ? (
            <View style={{ gap: spacing.sm }}>
              {me.capabilities.map((c) => (
                <Card key={c.service_id}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                    <Icon name="blessing" size={18} color={colors.primary} />
                    <Txt variant="bodyStrong">{c.title}</Txt>
                  </View>
                </Card>
              ))}
            </View>
          ) : (
            <Txt variant="callout" color={colors.inkSecondary}>
              No pujas selected yet.
            </Txt>
          )}
        </View>

        {/* Appearance + language */}
        <View>
          <SectionHeader title={t("appearance")} />
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: spacing.md }}>
              <Icon name="night" size={16} color={colors.primary} />
              <Txt variant="label" color={colors.inkSecondary}>
                {t("theme").toUpperCase()}
              </Txt>
            </View>
            <ThemeSelector />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.lg, marginBottom: spacing.sm }}>
              <Icon name="language" size={16} color={colors.primary} />
              <Txt variant="label" color={colors.inkSecondary}>
                {t("language").toUpperCase()}
              </Txt>
            </View>
            <WrapRow>
              <Chip label={t("hindi")} selected={locale === "hi"} onPress={() => setLocale("hi")} />
              <Chip label={t("english")} selected={locale === "en"} onPress={() => setLocale("en")} />
            </WrapRow>
          </Card>
        </View>

        {/* Notifications */}
        <View>
          <SectionHeader title={t("notifications")} />
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: colors.primaryTint,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="alertsActive" size={18} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong">{t("incomingSound")}</Txt>
                <Txt variant="caption" color={colors.inkSecondary}>
                  {t("incomingSoundHint")}
                </Txt>
              </View>
              <Switch
                value={soundOn}
                onValueChange={setOfferSoundEnabled}
                trackColor={{ false: colors.border, true: colors.primarySolid }}
                thumbColor={colors.surface}
                ios_backgroundColor={colors.border}
              />
            </View>
          </Card>
        </View>

        {/* Links */}
        <Card padded={false}>
          <LinkRow
            icon="shield"
            label={me.status === "approved" ? "Verification & KYC" : "Complete verification"}
            onPress={() => router.push("/verification")}
            first
          />
          <LinkRow icon="alerts" label="Notifications" onPress={() => router.push("/notifications")} />
          <LinkRow icon="support" label="Help & support" onPress={() => router.push("/support")} />
          {me.status !== "approved" ? (
            <LinkRow icon="forward" label="Continue onboarding" onPress={() => router.push("/onboard")} />
          ) : null}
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
          Pandit Ji Express · Partner app
        </Txt>
      </ScrollView>
    </View>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ flex: 1 }}>
      <Txt variant="micro" color={colors.inkMuted}>
        {label.toUpperCase()}
      </Txt>
      <View style={{ marginTop: 4 }}>{children}</View>
    </View>
  );
}

function LinkRow({ icon, label, onPress, first }: { icon: IconName; label: string; onPress: () => void; first?: boolean }) {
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
