/**
 * Settings → About → "Check for updates" entry. Shows the running version and
 * runs a manual OTA + policy check on demand, surfacing the resolved status
 * inline. Any resulting optional/mandatory/maintenance UI is handled globally
 * by <UpdateGate/>.
 */
import { useState } from "react";
import { View } from "react-native";
import {
  Button,
  Card,
  Icon,
  SectionHeader,
  Txt,
  spacing,
  useColors,
} from "../../design";
import { useI18n } from "../../lib/i18n";
import { useAppUpdates, type PolicyKind } from "../../lib/updates";

export function CheckForUpdatesCard() {
  const { t } = useI18n();
  const colors = useColors();
  const { appVersion, appBuild, runtimeVersion, checkNow, online } = useAppUpdates();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PolicyKind | null>(null);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    setBusy(true);
    setResult(null);
    setFailed(false);
    try {
      const kind = await checkNow();
      setResult(kind);
      if (kind === "unknown" || !online) setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const statusLine = () => {
    if (busy) return null;
    if (failed) return { icon: "warning" as const, color: colors.warning, text: t("updateOfflineNote") };
    if (result === "ok") return { icon: "checkCircle" as const, color: colors.success, text: t("upToDate") };
    if (result === "optional" || result === "mandatory")
      return { icon: "refresh" as const, color: colors.primary, text: t("updateAvailable") };
    if (result === "maintenance")
      return { icon: "schedule" as const, color: colors.warning, text: t("maintenanceTitle") };
    return null;
  };
  const status = statusLine();

  const versionText =
    appBuild != null ? `${appVersion} (${appBuild})` : appVersion;

  return (
    <Card>
      <SectionHeader title={t("about")} />
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.xs }}>
        <Txt variant="body" color={colors.inkSecondary}>
          {t("appVersion")}
        </Txt>
        <Txt variant="bodyStrong">{versionText}</Txt>
      </View>
      {runtimeVersion ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.md }}>
          <Txt variant="caption" color={colors.inkMuted}>
            runtime
          </Txt>
          <Txt variant="caption" color={colors.inkMuted}>
            {runtimeVersion}
          </Txt>
        </View>
      ) : (
        <View style={{ height: spacing.sm }} />
      )}
      {status ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: spacing.md }}>
          <Icon name={status.icon} size={16} color={status.color} />
          <Txt variant="callout" color={status.color} style={{ flex: 1 }}>
            {status.text}
          </Txt>
        </View>
      ) : null}
      <Button
        label={busy ? t("checkingForUpdates") : t("checkForUpdates")}
        icon="refresh"
        variant="outline"
        loading={busy}
        onPress={run}
      />
    </Card>
  );
}
