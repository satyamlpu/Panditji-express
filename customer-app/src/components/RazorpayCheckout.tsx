/**
 * Razorpay Standard Checkout, embedded (native).
 *
 * Approach (documented choice): instead of the `react-native-razorpay` native
 * SDK — which has no Expo config plugin and needs manual Podfile/Info.plist edits
 * incompatible with pure CNG, and no web story — we load Razorpay's official
 * Standard Checkout (checkout.razorpay.com/v1/checkout.js) inside a WebView. This
 * is CNG-friendly (react-native-webview ships an Expo plugin), keeps the web
 * export building, and uses the same hosted checkout Razorpay maintains.
 *
 * Trust boundary: the client NEVER confirms payment. The order is created
 * server-side (amount derived from the booking); the backend marks it paid only
 * after its signature-verified webhook. A "success" here only means the sheet
 * closed on a completed attempt — the screen then reconciles via the backend.
 */
import { useMemo } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { Icon, Txt, spacing, useColors } from "../design";
import { RAZORPAY_BUSINESS_NAME, RAZORPAY_KEY_ID } from "../lib/env";
import type { RazorpayOrder } from "../services";

export type CheckoutOutcome = "success" | "failed" | "dismissed";

function buildHtml(opts: Record<string, unknown>): string {
  const optsJson = JSON.stringify(opts);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
</head><body style="margin:0;background:#ffffff">
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script>
  function post(type, data){ if(window.ReactNativeWebView){ window.ReactNativeWebView.postMessage(JSON.stringify({type:type, data:data||null})); } }
  try {
    var options = ${optsJson};
    options.handler = function(resp){ post('success', resp); };
    options.modal = { ondismiss: function(){ post('dismissed'); } };
    var rzp = new Razorpay(options);
    rzp.on('payment.failed', function(r){ post('failed', r && r.error ? r.error : null); });
    rzp.open();
  } catch (e) { post('failed', { description: String(e) }); }
</script></body></html>`;
}

export function RazorpayCheckout({
  visible,
  order,
  prefillName,
  prefillContact,
  description = "Puja booking",
  onResult,
}: {
  visible: boolean;
  order: RazorpayOrder | null;
  prefillName?: string | null;
  prefillContact?: string | null;
  description?: string;
  onResult: (outcome: CheckoutOutcome) => void;
}) {
  const colors = useColors();

  const html = useMemo(() => {
    if (!order) return "";
    return buildHtml({
      key: RAZORPAY_KEY_ID,
      order_id: order.provider_order_id,
      amount: order.amount_paise,
      currency: "INR",
      name: RAZORPAY_BUSINESS_NAME,
      description,
      prefill: {
        ...(prefillName ? { name: prefillName } : {}),
        ...(prefillContact ? { contact: prefillContact } : {}),
      },
      theme: { color: "#9A1C24" },
    });
  }, [order, prefillName, prefillContact, description]);

  return (
    <Modal visible={visible && !!order} animationType="slide" onRequestClose={() => onResult("dismissed")}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface }} edges={["top"]}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          <Txt variant="h3">Secure payment</Txt>
          <Pressable accessibilityLabel="Close payment" hitSlop={10} onPress={() => onResult("dismissed")}>
            <Icon name="close" size={22} color={colors.ink} />
          </Pressable>
        </View>
        {order ? (
          <WebView
            originWhitelist={["*"]}
            source={{ html, baseUrl: "https://checkout.razorpay.com" }}
            onMessage={(e) => {
              try {
                const msg = JSON.parse(e.nativeEvent.data) as { type: CheckoutOutcome };
                if (msg.type === "success" || msg.type === "failed" || msg.type === "dismissed") {
                  onResult(msg.type);
                }
              } catch {
                /* ignore malformed bridge messages */
              }
            }}
            javaScriptEnabled
            domStorageEnabled
            style={{ flex: 1, backgroundColor: colors.surface }}
          />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
