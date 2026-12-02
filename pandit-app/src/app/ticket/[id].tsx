import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { ApiError } from "../../lib/api";
import { useResource } from "../../hooks";
import { supportService } from "../../services";
import {
  Button,
  Card,
  ErrorState,
  FormInput,
  Icon,
  InlineError,
  Loading,
  StatusIndicator,
  Txt,
  radius,
  spacing,
  useColors,
} from "../../design";

export default function TicketDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const { data: ticket, error: loadError, reload: load, setData: setTicket } = useResource(
    () => supportService.getTicket(id),
  );
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const send = async () => {
    if (reply.trim().length < 1) return;
    setSending(true);
    setReplyError(null);
    try {
      const updated = await supportService.reply(id, reply.trim());
      setTicket(updated);
      setReply("");
    } catch (e) {
      setReplyError(e instanceof ApiError ? e.message : "Could not send your reply.");
    } finally {
      setSending(false);
    }
  };

  if (!ticket) {
    if (loadError) return <ErrorState body="Could not load this request." onRetry={load} />;
    return <Loading />;
  }

  const mine = (author: string) => /you|partner|pandit/i.test(author);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 96 : 0}
    >
      <ScrollView
        style={{ backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <Txt variant="h3" style={{ flex: 1 }}>
            {ticket.subject}
          </Txt>
          <StatusIndicator status={ticket.status} />
        </View>
        <Txt variant="caption" color={colors.inkMuted} style={{ marginTop: 4 }}>#{ticket.ref}</Txt>
        {ticket.resolution ? (
          <View style={{ flexDirection: "row", gap: 6, marginTop: spacing.sm }}>
            <Icon name="checkCircle" size={15} color={colors.success} />
            <Txt variant="callout" color={colors.success} style={{ flex: 1 }}>
              {ticket.resolution}
            </Txt>
          </View>
        ) : null}
      </Card>

      {ticket.messages.map((m, i) => (
        <View
          key={i}
          style={{
            alignSelf: mine(m.author) ? "flex-end" : "flex-start",
            maxWidth: "88%",
            backgroundColor: mine(m.author) ? colors.primaryTint : colors.surface,
            borderWidth: 1,
            borderColor: mine(m.author) ? colors.primaryText : colors.border,
            borderRadius: radius.lg,
            padding: spacing.md,
          }}
        >
          <Txt variant="micro" color={colors.inkSecondary}>{m.author}</Txt>
          <Txt variant="body" style={{ marginTop: 3 }}>{m.body}</Txt>
        </View>
      ))}

      <Card>
        <FormInput label="Reply" value={reply} onChangeText={setReply} placeholder="Type your reply" multiline />
        {replyError ? <View style={{ marginBottom: spacing.md }}><InlineError message={replyError} /></View> : null}
        <Button label={sending ? "Sending…" : "Send reply"} onPress={send} loading={sending} disabled={reply.trim().length === 0} />
      </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
