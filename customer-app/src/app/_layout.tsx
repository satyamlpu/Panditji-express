import * as Sentry from "@sentry/react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "../lib/auth";
import { I18nProvider } from "../lib/i18n";
import { NotificationsGate } from "../lib/notifications";
import { OfflineBanner } from "../components/OfflineBanner";
import { UpdateGate } from "../components/updates/UpdateGate";
import { ActivityLockProvider, AppUpdatesProvider, RemoteConfigProvider } from "../lib/updates";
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
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="addresses" options={{ title: "Saved addresses" }} />
        <Stack.Screen name="support" options={{ title: "Help & support" }} />
        <Stack.Screen name="ticket/[id]" options={{ title: "Support request" }} />
        <Stack.Screen name="book/[slug]" options={{ title: "Confirm booking" }} />
        <Stack.Screen name="booking/[id]" options={{ title: "Your booking" }} />
      </Stack>
      <NotificationsGate />
      <OfflineBanner />
      <UpdateGate />
    </>
  );
}

function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <I18nProvider>
          <ActivityLockProvider>
            <RemoteConfigProvider>
              <AppUpdatesProvider>
                <AuthProvider>
                  <ThemedStack />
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
