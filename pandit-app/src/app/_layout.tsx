import * as Sentry from "@sentry/react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "../lib/auth";
import { PresenceProvider } from "../lib/presence";
import { I18nProvider } from "../lib/i18n";
import { OfflineBanner } from "../components/OfflineBanner";
import { UpdateGate } from "../components/updates/UpdateGate";
import { ActivityLockProvider, AppUpdatesProvider, RemoteConfigProvider } from "../lib/updates";
import { initNotifications } from "../lib/notifications";
import { initPushDeepLinks } from "../lib/push";
import { initSoundPref } from "../lib/soundPrefs";
import { ThemeProvider, useTheme } from "../design";
import "../lib/observability";

/**
 * Stack chrome driven by the active theme. The global status bar stays "light"
 * because the stack headers are the crimson brand colour in both schemes; the
 * content background and header tint follow the resolved light/dark tokens.
 */
function ThemedStack() {
  const { colors } = useTheme();
  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.primaryStrong },
          headerTintColor: colors.onPrimary,
          headerTitleStyle: { color: colors.onPrimary, fontWeight: "700" },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="onboard" options={{ title: "Partner onboarding" }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="job/[id]" options={{ title: "Active puja" }} />
        <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
        <Stack.Screen name="support" options={{ title: "Help & support" }} />
        <Stack.Screen name="ticket/[id]" options={{ title: "Support request" }} />
        <Stack.Screen name="verification" options={{ title: "Verification & KYC" }} />
      </Stack>
      <OfflineBanner />
      <UpdateGate />
    </>
  );
}

function RootLayout() {
  // One-time app-init side effects: hydrate the sound preference and set up the
  // booking-offers notification channel + permission. Both are best-effort and
  // no-op on web.
  useEffect(() => {
    initSoundPref();
    initNotifications();
    // Deep-link taps on new-offer notifications (foreground / background / cold
    // start) to the dashboard, where the live offer + in-app alert are shown.
    const cleanup = initPushDeepLinks();
    return cleanup;
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <I18nProvider>
          <ActivityLockProvider>
            <RemoteConfigProvider>
              <AppUpdatesProvider>
                <AuthProvider>
                  <PresenceProvider>
                    <ThemedStack />
                  </PresenceProvider>
                </AuthProvider>
              </AppUpdatesProvider>
            </RemoteConfigProvider>
          </ActivityLockProvider>
        </I18nProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(RootLayout);
