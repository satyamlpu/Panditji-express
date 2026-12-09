/**
 * Prominent background-location disclosure (Google Play policy).
 *
 * Shown IN-APP immediately before the OS background-location permission request
 * is made — never after. It states, in plain language, what is collected, WHEN
 * (including while the app is in the background or the screen is off), WHY, and
 * HOW to turn it off. The user must take an affirmative action ("Allow") before
 * any background permission is requested; "Not now" keeps background sharing off
 * (foreground live-location still works while the app is open).
 */
import { Modal, ScrollView, View } from "react-native";
import { Button, Icon, Txt, radius, spacing, useColors } from "../design";

export function BackgroundLocationDisclosure({
  visible,
  onAllow,
  onDeny,
}: {
  visible: boolean;
  onAllow: () => void;
  onDeny: () => void;
}) {
  const colors = useColors();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDeny}>
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.5)",
          justifyContent: "center",
          padding: spacing.lg,
        }}
      >
        <View
          style={{
            backgroundColor: colors.bg,
            borderRadius: radius.lg,
            padding: spacing.xl,
            maxHeight: "86%",
          }}
        >
          <View style={{ alignItems: "center", marginBottom: spacing.md }}>
            <Icon name="navigation" size={34} color={colors.ink} />
            <Txt variant="h3" style={{ marginTop: spacing.sm, textAlign: "center" }}>
              Share your live location
            </Txt>
          </View>

          <ScrollView style={{ marginBottom: spacing.md }}>
            <Txt variant="body" color={colors.ink}>
              Pandit Ji Express collects your device&apos;s precise location to show
              the customer your live position and estimated time of arrival for the
              booking you are travelling to.
            </Txt>
            <Txt variant="body" color={colors.ink} style={{ marginTop: spacing.sm }}>
              So the ETA stays accurate even when you switch apps, lock your phone,
              or the screen turns off, this app collects location in the background
              while you are sharing — only for an active job. A permanent status
              notification is shown the whole time background sharing is on.
            </Txt>
            <Txt variant="body" color={colors.ink} style={{ marginTop: spacing.sm }}>
              Your location is never collected when you are not sharing for a job.
              You can stop any time by turning off &quot;Share location&quot; on the
              job screen or completing the job, and you can revoke the permission in
              Android Settings → Apps → Pandit Ji Express Partner → Permissions →
              Location.
            </Txt>
          </ScrollView>

          <Button label="Allow location sharing" icon="navigation" onPress={onAllow} />
          <Button
            label="Not now"
            variant="ghost"
            onPress={onDeny}
            style={{ marginTop: spacing.xs }}
          />
        </View>
      </View>
    </Modal>
  );
}
