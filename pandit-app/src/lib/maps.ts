/**
 * maps — credential-free "open in the device maps app" deep links.
 *
 * This is the always-available navigation fallback: it never needs a Maps API
 * key. It hands off to the platform's own maps app (Apple Maps on iOS, a geo:
 * intent on Android → Google Maps/any maps app), falling back to the universal
 * Google Maps directions URL (which opens the app if installed, else the
 * browser). Works on web too (opens a new tab).
 */
import { Linking, Platform } from "react-native";

export function openDirections(lat: number, lng: number, label?: string): void {
  const latlng = `${lat},${lng}`;
  const universal = `https://www.google.com/maps/dir/?api=1&destination=${latlng}`;
  const encoded = label ? encodeURIComponent(label) : latlng;
  const url =
    Platform.OS === "ios"
      ? `maps://?daddr=${latlng}&q=${encoded}`
      : Platform.OS === "android"
        ? `geo:${latlng}?q=${latlng}(${encoded})`
        : universal;
  Linking.openURL(url).catch(() => {
    Linking.openURL(universal).catch(() => {
      /* nothing more we can do */
    });
  });
}
