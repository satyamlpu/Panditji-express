import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

// Lightweight localization foundation. Hindi-first (the product and audience
// default to Hindi); English is opt-in. Device auto-detection can be layered on
// later via expo-localization — this scaffold persists an explicit choice.
export type Locale = "hi" | "en";
const LOCALE_KEY = "pje_locale"; // a UI preference, not a secret → AsyncStorage
const DEFAULT_LOCALE: Locale = "hi";

type Dict = Record<string, string>;

// Common cross-screen strings. Screen-specific copy is added as screens are
// localized (PHASE 3/4); unknown keys fall back to English, then the key itself.
const en: Dict = {
  continue: "Continue",
  cancel: "Cancel",
  signOut: "Sign out",
  deleteAccount: "Delete account",
  deleteAccountTitle: "Delete your account?",
  deleteAccountBody:
    "This permanently deletes your Pandit account and personal data. Completed-booking and payout records required by law are kept but anonymised. This cannot be undone.",
  deleteAccountConfirm: "Delete",
  deleteAccountActiveBookings:
    "Please complete or cancel your active bookings before deleting your account.",
  deleteAccountError: "Could not delete your account. Please try again or contact support.",
  retry: "Retry",
  loading: "Loading…",
  somethingWentWrong: "Something went wrong",
  offline: "You're offline",
  backOnline: "Back online",
  language: "Language",
  english: "English",
  hindi: "हिन्दी",
  login: "Login",
  logout: "Log out",
  goOnline: "Go online",
  goOffline: "Go offline",
  // Availability
  youreOnline: "You're online",
  youreOffline: "You're offline",
  onABooking: "On a booking",
  onlineHint: "Receiving booking requests nearby",
  offlineHint: "Go online to start receiving requests",
  busyHint: "Finish your active puja to change this",
  // Incoming offer (flagship)
  newRequest: "New booking request",
  expiring: "Expiring",
  toRespond: "to respond",
  customerArea: "Customer area",
  distance: "Distance",
  requested: "Requested",
  estimatedEarnings: "Est. earnings",
  accept: "Accept",
  decline: "Decline",
  incomingRequests: "Incoming requests",
  waitingForRequests: "Waiting for requests",
  // Profile
  appearance: "Appearance",
  theme: "Theme",
  notifications: "Notifications",
  incomingSound: "Incoming booking sound",
  incomingSoundHint: "Play the alert chime when a new request arrives",
  // app updates
  about: "About",
  appVersion: "Version",
  checkForUpdates: "Check for updates",
  checkingForUpdates: "Checking…",
  upToDate: "You're on the latest version",
  updateAvailable: "Update available",
  updateOptionalBody: "A new version of Pandit Ji Partner is available with improvements and fixes.",
  updateNow: "Update now",
  updateLater: "Later",
  whatsNew: "What's new",
  updateMandatoryTitle: "Update required",
  updateMandatoryBody:
    "Please update to the latest version to keep using Pandit Ji Partner.",
  updateDownload: "Download update",
  maintenanceTitle: "Under maintenance",
  maintenanceBody:
    "Pandit Ji Partner is undergoing scheduled maintenance. Please check back shortly.",
  updateReadyTitle: "Update ready",
  updateReadyBody: "Restart to apply the latest update.",
  restart: "Restart",
  updateFailed: "Couldn't update",
  updateFailedBody:
    "We couldn't download the latest update. You can keep using the app and try again.",
  updateOfflineNote: "You're offline. We'll check for updates when you're back online.",
  dismiss: "Dismiss",
};

const hi: Dict = {
  continue: "आगे बढ़ें",
  cancel: "रद्द करें",
  signOut: "साइन आउट",
  deleteAccount: "खाता हटाएँ",
  deleteAccountTitle: "अपना खाता हटाएँ?",
  deleteAccountBody:
    "इससे आपका पंडित खाता और निजी डेटा स्थायी रूप से हट जाएगा। कानूनन आवश्यक पूर्ण-बुकिंग और भुगतान रिकॉर्ड रखे जाते हैं पर अनाम कर दिए जाते हैं। इसे पूर्ववत नहीं किया जा सकता।",
  deleteAccountConfirm: "हटाएँ",
  deleteAccountActiveBookings:
    "खाता हटाने से पहले कृपया अपनी सक्रिय बुकिंग पूरी करें या रद्द करें।",
  deleteAccountError: "आपका खाता नहीं हटाया जा सका। कृपया पुनः प्रयास करें या सहायता से संपर्क करें।",
  retry: "फिर से",
  loading: "लोड हो रहा है…",
  somethingWentWrong: "कुछ गड़बड़ हो गई",
  offline: "आप ऑफ़लाइन हैं",
  backOnline: "फिर ऑनलाइन",
  language: "भाषा",
  english: "English",
  hindi: "हिन्दी",
  login: "लॉगिन",
  logout: "लॉग आउट",
  goOnline: "ऑनलाइन जाएँ",
  goOffline: "ऑफ़लाइन जाएँ",
  // Availability
  youreOnline: "आप ऑनलाइन हैं",
  youreOffline: "आप ऑफ़लाइन हैं",
  onABooking: "बुकिंग पर हैं",
  onlineHint: "आस-पास की बुकिंग मिल रही हैं",
  offlineHint: "अनुरोध पाने के लिए ऑनलाइन जाएँ",
  busyHint: "बदलने के लिए पहले चल रही पूजा पूरी करें",
  // Incoming offer (flagship)
  newRequest: "नई बुकिंग अनुरोध",
  expiring: "समाप्त हो रहा",
  toRespond: "में जवाब दें",
  customerArea: "ग्राहक क्षेत्र",
  distance: "दूरी",
  requested: "अनुरोध",
  estimatedEarnings: "अनुमानित कमाई",
  accept: "स्वीकारें",
  decline: "अस्वीकारें",
  incomingRequests: "आ रहे अनुरोध",
  waitingForRequests: "अनुरोध की प्रतीक्षा",
  // Profile
  appearance: "दिखावट",
  theme: "थीम",
  notifications: "सूचनाएँ",
  incomingSound: "नई बुकिंग ध्वनि",
  incomingSoundHint: "नया अनुरोध आने पर अलर्ट ध्वनि बजाएँ",
  // app updates
  about: "ऐप के बारे में",
  appVersion: "संस्करण",
  checkForUpdates: "अपडेट जांचें",
  checkingForUpdates: "जाँच हो रही है…",
  upToDate: "आप नवीनतम संस्करण पर हैं",
  updateAvailable: "अपडेट उपलब्ध है",
  updateOptionalBody: "पंडित जी पार्टनर का नया संस्करण उपलब्ध है, जिसमें सुधार और बदलाव हैं।",
  updateNow: "अभी अपडेट करें",
  updateLater: "बाद में",
  whatsNew: "नया क्या है",
  updateMandatoryTitle: "अपडेट ज़रूरी है",
  updateMandatoryBody:
    "पंडित जी पार्टनर का उपयोग जारी रखने के लिए कृपया नवीनतम संस्करण पर अपडेट करें।",
  updateDownload: "अपडेट डाउनलोड करें",
  maintenanceTitle: "रखरखाव जारी है",
  maintenanceBody:
    "पंडित जी पार्टनर में नियोजित रखरखाव चल रहा है। कृपया थोड़ी देर बाद फिर आएँ।",
  updateReadyTitle: "अपडेट तैयार है",
  updateReadyBody: "नवीनतम अपडेट लागू करने के लिए पुनः आरंभ करें।",
  restart: "पुनः आरंभ करें",
  updateFailed: "अपडेट नहीं हो सका",
  updateFailedBody:
    "हम नवीनतम अपडेट डाउनलोड नहीं कर सके। आप ऐप का उपयोग जारी रख सकते हैं और फिर कोशिश कर सकते हैं।",
  updateOfflineNote: "आप ऑफ़लाइन हैं। ऑनलाइन होने पर हम अपडेट जाँचेंगे।",
  dismiss: "खारिज करें",
};

const DICTS: Record<Locale, Dict> = { en, hi };

interface I18nValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: string) => string;
}

const Ctx = createContext<I18nValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (k) => k,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLoc] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(LOCALE_KEY);
        if (saved === "hi" || saved === "en") setLoc(saved);
      } catch {
        // keep default
      }
    })();
  }, []);

  const setLocale = (l: Locale) => {
    setLoc(l);
    AsyncStorage.setItem(LOCALE_KEY, l).catch(() => {});
  };

  const t = (key: string) => DICTS[locale][key] ?? en[key] ?? key;

  return <Ctx.Provider value={{ locale, setLocale, t }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
