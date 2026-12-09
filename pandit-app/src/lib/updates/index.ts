/**
 * App-update / remote-config / feature-flag client — public surface.
 *
 * Providers compose in this order (outermost first): ActivityLockProvider →
 * RemoteConfigProvider → AppUpdatesProvider. Render <UpdateGate/> once at the
 * app root so maintenance / mandatory / optional / OTA UI can appear over any
 * screen (but never during a protected activity).
 */
export { ActivityLockProvider, useActivityLock, useIsLocked, ProtectedActivity } from "./activityLock";
export type { ProtectedActivityKey } from "./activityLock";
export { RemoteConfigProvider, useRemoteConfig, useFeatureFlag } from "./remoteConfig";
export { AppUpdatesProvider, useAppUpdates } from "./useAppUpdates";
export type { AppUpdatesValue, PolicyKind, OtaStatus } from "./useAppUpdates";
export { APP_TYPE, DOWNLOAD_PATH, DOWNLOAD_URL, WEBSITE_BASE, PACKAGE_ID, PLAY_STORE_URL } from "./appMeta";
export { APP_VERSION, APP_BUILD } from "./appVersion";
export {
  DISTRIBUTION,
  isPlayInstall,
  applyDistribution,
  nativeUpdateTarget,
  type Distribution,
} from "./distribution";
export * from "./types";
