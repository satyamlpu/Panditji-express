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
import { Linking, Modal, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { Icon, Txt, spacing, useColors } from "../design";
import { ProtectedActivity, useActivityLock } from "../lib/updates";
import { RAZORPAY_BUSINESS_NAME, RAZORPAY_KEY_ID } from "../lib/env";
import type { RazorpayOrder } from "../services";

export type CheckoutOutcome = "success" | "failed" | "dismissed";

/**
 * Razorpay's officially-supported WebView UPI-intent configuration.
 *
 * UPI apps are the dominant Indian payment method, and inside a WebView they are
 * launched via deep links (`upi:`, `intent:`, plus app-specific schemes such as
 * `phonepe:`/`paytmmp:`/`gpay:`/`tez:`/`credpay:`/`bhim:`). Two pieces make this
 * work, both required by Razorpay's own WebView docs:
 *   1. `webview_intent: true` in the checkout options — tells checkout.js it is
 *      running inside a WebView so it emits UPI-intent deep links instead of
 *      assuming a full browser.
 *   2. Intercepting those non-http(s) deep links in `onShouldStartLoadWithRequest`
 *      and handing them to the OS via `Linking.openURL`, returning `false` so the
 *      WebView does not try to load a scheme it cannot (which otherwise throws
 *      `ERR_UNKNOWN_URL_SCHEME` on Android and dead-ends the payment).
 *
 * Security controls: `originWhitelist` is pinned to Razorpay origins only (the
 * injected HTML's `baseUrl` is checkout.razorpay.com), and — unchanged — the
 * client NEVER confirms payment. Truth stays server-side (signature-verified
 * webhook); a bridge "success" only closes the sheet and triggers reconciliation.
 */

/** http/https/about load inside the WebView; everything else is an app deep link. */
const WEB_SCHEME = /^(https?|about):/i;

/** Razorpay-only origins (plus about:blank for the injected HTML base). */
const RAZORPAY_ORIGIN_WHITELIST = [
  "https://checkout.razorpay.com",
  "https://api.razorpay.com",
  "https://*.razorpay.com",
  "about:blank",
];

/**
 * Route a WebView navigation: let http(s)/about load in-WebView; hand any other
 * scheme (UPI-app deep link) to the OS and block the WebView load. Guarded so a
 * missing UPI app / failed handoff never crashes the checkout sheet.
 */
function handleShouldStartLoad(request: ShouldStartLoadRequest): boolean {
  const url = request.url || "";
  if (WEB_SCHEME.test(url)) return true;
  Linking.openURL(url).catch(() => {
    /* no UPI app for this scheme, or OS refused — stay on the sheet */
  });
  return false;
}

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
  // Never let an OTA reload or update prompt interrupt an open checkout sheet.
  useActivityLock(ProtectedActivity.Payment, visible && !!order);

  const html = useMemo(() => {
    if (!order) return "";
    return buildHtml({
      key: RAZORPAY_KEY_ID,
      order_id: order.provider_order_id,
      amount: order.amount_paise,
      currency: "INR",
      name: RAZORPAY_BUSINESS_NAME,
      description,
      // Required by Razorpay so checkout.js emits UPI-intent deep links inside a
      // WebView (see the file-level note); the deep links are then handed off in
      // onShouldStartLoadWithRequest below.
      webview_intent: true,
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
            originWhitelist={RAZORPAY_ORIGIN_WHITELIST}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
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
