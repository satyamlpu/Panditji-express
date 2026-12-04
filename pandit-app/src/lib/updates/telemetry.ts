/**
 * Update telemetry — reuses the existing Sentry setup (see `lib/observability`).
 * All calls are no-ops when Sentry is not configured (no DSN), so local/dev
 * builds never phone home. Errors in the update layer are recorded but never
 * rethrown: a failing update service must not take the app down.
 */
import * as Sentry from "@sentry/react-native";

export function reportUpdateError(context: string, error: unknown): void {
  const err = error instanceof Error ? error : new Error(String(error));
  try {
    Sentry.captureException(err, {
      tags: { subsystem: "app-update", update_context: context },
    });
  } catch {
    // Sentry uninitialised — ignore.
  }
  if (__DEV__) console.warn(`[app-update] ${context}: ${err.message}`);
}

export function reportUpdateEvent(message: string, data?: Record<string, unknown>): void {
  try {
    Sentry.addBreadcrumb({ category: "app-update", level: "info", message, data });
  } catch {
    // ignore
  }
  if (__DEV__) console.log(`[app-update] ${message}`, data ?? "");
}
