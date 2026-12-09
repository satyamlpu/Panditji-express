/**
 * Presentational update surfaces, built on the shared design system (tokens,
 * Txt, Button, Icon, BottomSheet). Light/Dark aware, Hindi/English aware, and
 * WCAG-AA sized (44/48pt targets via the design Button). No business logic here
 * — <UpdateGate/> decides which of these to show.
 */
import { Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BottomSheet,
  Button,
  Icon,
  Txt,
  radius,
  spacing,
  useColors,
  type IconName,
} from "../../design";
import { useI18n, type Locale } from "../../lib/i18n";
import { DISTRIBUTION, DOWNLOAD_URL, nativeUpdateTarget, PLAY_STORE_URL } from "../../lib/updates";
import type { UpdatePolicy } from "../../lib/updates";

/** Pick the localized string, falling back to the other language then empty. */
function pick(locale: Locale, en: string | null | undefined, hi: string | null | undefined): string {
  const primary = locale === "hi" ? hi : en;
  return (primary ?? en ?? hi ?? "").trim();
}

/** Where a native update should send the user: Play listing for Play builds,
 *  explicit policy URL / website APK otherwise. A Play install is never sent to
 *  the website APK. */
function downloadTarget(policy: UpdatePolicy | null): string {
  return nativeUpdateTarget(policy, {
    distribution: DISTRIBUTION,
    playUrl: PLAY_STORE_URL,
    downloadUrl: DOWNLOAD_URL,
  });
}

function openDownload(policy: UpdatePolicy | null) {
  Linking.openURL(downloadTarget(policy)).catch(() => {});
}

/* ── Full-screen blocking shell ───────────────────────────────────────────── */
function BlockingShell({
  icon,
  tint,
  title,
  body,
  notes,
  children,
}: {
  icon: IconName;
  tint: string;
  title: string;
  body: string;
  notes?: string | null;
  children?: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={() => {}}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: "center",
            justifyContent: "center",
            padding: spacing.xxl,
            gap: spacing.lg,
          }}
        >
          <View
            style={{
              width: 88,
              height: 88,
              borderRadius: 44,
              backgroundColor: tint,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name={icon} size={38} color={colors.primary} />
          </View>
          <Txt variant="h1" style={{ textAlign: "center" }}>
            {title}
          </Txt>
          <Txt variant="body" color={colors.inkSecondary} style={{ textAlign: "center" }}>
            {body}
          </Txt>
          {notes ? (
            <View
              style={{
                alignSelf: "stretch",
                backgroundColor: colors.surfaceAlt,
                borderRadius: radius.md,
                padding: spacing.lg,
              }}
            >
              <Txt variant="callout" color={colors.inkSecondary}>
                {notes}
              </Txt>
            </View>
          ) : null}
          {children}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/* ── Maintenance (blocking, no action) ────────────────────────────────────── */
export function MaintenanceScreen({ policy }: { policy: UpdatePolicy | null }) {
  const { t, locale } = useI18n();
  const message = pick(locale, policy?.maintenance_message, policy?.maintenance_message_hi);
  return (
    <BlockingShell
      icon="schedule"
      tint={useColors().warningTint}
      title={t("maintenanceTitle")}
      body={message || t("maintenanceBody")}
    />
  );
}

/* ── Mandatory native update (blocking → download) ────────────────────────── */
export function MandatoryUpdateScreen({ policy }: { policy: UpdatePolicy | null }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const notes = pick(locale, policy?.release_notes, policy?.release_notes_hi);
  return (
    <BlockingShell
      icon="refresh"
      tint={colors.primaryTint}
      title={t("updateMandatoryTitle")}
      body={t("updateMandatoryBody")}
      notes={notes || null}
    >
      <View style={{ alignSelf: "stretch", marginTop: spacing.md }}>
        <Button label={t("updateDownload")} icon="share" onPress={() => openDownload(policy)} />
        {policy?.latest_version ? (
          <Txt
            variant="caption"
            color={colors.inkMuted}
            style={{ textAlign: "center", marginTop: spacing.md }}
          >
            {t("appVersion")} {policy.latest_version}
          </Txt>
        ) : null}
      </View>
    </BlockingShell>
  );
}

/* ── Optional native update (dismissible sheet) ───────────────────────────── */
export function OptionalUpdateSheet({
  visible,
  policy,
  onDismiss,
}: {
  visible: boolean;
  policy: UpdatePolicy | null;
  onDismiss: () => void;
}) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const notes = pick(locale, policy?.release_notes, policy?.release_notes_hi);
  return (
    <BottomSheet visible={visible} onClose={onDismiss} title={t("updateAvailable")}>
      <Txt variant="body" color={colors.inkSecondary} style={{ marginBottom: spacing.lg }}>
        {t("updateOptionalBody")}
      </Txt>
      {notes ? (
        <View
          style={{
            backgroundColor: colors.surfaceAlt,
            borderRadius: radius.md,
            padding: spacing.lg,
            marginBottom: spacing.lg,
          }}
        >
          <Txt variant="label" style={{ marginBottom: spacing.xs }}>
            {t("whatsNew")}
          </Txt>
          <Txt variant="callout" color={colors.inkSecondary}>
            {notes}
          </Txt>
        </View>
      ) : null}
      <Button label={t("updateNow")} icon="share" onPress={() => openDownload(policy)} />
      <View style={{ height: spacing.sm }} />
      <Button label={t("updateLater")} variant="ghost" onPress={onDismiss} />
    </BottomSheet>
  );
}

/* ── Non-blocking bottom bars (OTA ready / OTA failed) ─────────────────────── */
function BottomBar({
  icon,
  title,
  body,
  tint,
  actionLabel,
  onAction,
  onDismiss,
}: {
  icon: IconName;
  title: string;
  body: string;
  tint: string;
  actionLabel: string;
  onAction: () => void;
  onDismiss?: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <View
        style={{
          margin: spacing.lg,
          marginBottom: insets.bottom + spacing.lg,
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.border,
          padding: spacing.lg,
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.md,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: tint,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={icon} size={20} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt variant="bodyStrong">{title}</Txt>
          <Txt variant="caption" color={colors.inkSecondary}>
            {body}
          </Txt>
        </View>
        <Button label={actionLabel} size="sm" full={false} onPress={onAction} />
        {onDismiss ? (
          <Pressable onPress={onDismiss} hitSlop={10} accessibilityLabel="Dismiss">
            <Icon name="close" size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function UpdateReadyBar({ onRestart }: { onRestart: () => void }) {
  const { t } = useI18n();
  return (
    <BottomBar
      icon="refresh"
      tint={useColors().successTint}
      title={t("updateReadyTitle")}
      body={t("updateReadyBody")}
      actionLabel={t("restart")}
      onAction={onRestart}
    />
  );
}

export function UpdateFailedBar({
  onRetry,
  onDismiss,
}: {
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  return (
    <BottomBar
      icon="warning"
      tint={useColors().warningTint}
      title={t("updateFailed")}
      body={t("updateFailedBody")}
      actionLabel={t("retry")}
      onAction={onRetry}
      onDismiss={onDismiss}
    />
  );
}
