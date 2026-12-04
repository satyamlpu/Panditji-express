/**
 * The running app's identity, read from the Expo manifest. Used to ask the
 * backend policy/flag endpoints "what should THIS build do".
 */
import Constants from "expo-constants";
import { Platform } from "react-native";
import type { UpdatePlatform } from "./types";

const cfg = Constants.expoConfig;

/** Marketing version string, e.g. "1.0.0". */
export const APP_VERSION: string = cfg?.version ?? "1.0.0";

/** Native build number (iOS `buildNumber`, Android `versionCode`), if known. */
export const APP_BUILD: number | undefined =
  Platform.OS === "ios"
    ? cfg?.ios?.buildNumber != null
      ? Number(cfg.ios.buildNumber)
      : undefined
    : typeof cfg?.android?.versionCode === "number"
      ? cfg.android.versionCode
      : undefined;

/** The policy endpoint only knows android/ios; web maps to android defensively. */
export const UPDATE_PLATFORM: UpdatePlatform = Platform.OS === "ios" ? "ios" : "android";

/** Update checks only make sense on a native binary, not the web export. */
export const IS_NATIVE_MOBILE = Platform.OS === "ios" || Platform.OS === "android";
