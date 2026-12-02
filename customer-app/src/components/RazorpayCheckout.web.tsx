/**
 * Web variant: Razorpay WebView checkout is native-only (razorpayEnabled() is
 * false on web), so this is never opened. Kept as a no-op so the web bundle does
 * not import react-native-webview's native checkout path.
 */
import type { RazorpayOrder } from "../services";

export type CheckoutOutcome = "success" | "failed" | "dismissed";

export function RazorpayCheckout(_props: {
  visible: boolean;
  order: RazorpayOrder | null;
  prefillName?: string | null;
  prefillContact?: string | null;
  description?: string;
  onResult: (outcome: CheckoutOutcome) => void;
}) {
  return null;
}
