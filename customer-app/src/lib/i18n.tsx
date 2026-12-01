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
  retry: "Retry",
  tryAgain: "Try again",
  loading: "Loading…",
  somethingWentWrong: "Something went wrong",
  couldNotLoad: "We couldn't load this. Check your connection and try again.",
  offline: "You're offline",
  backOnline: "Back online",
  language: "Language",
  english: "English",
  hindi: "हिन्दी",
  login: "Login",
  logout: "Log out",
  book: "Book",
  // profile / settings
  profile: "Profile",
  appearance: "Appearance",
  appearanceHint: "Choose how the app looks. System follows your device setting.",
  languageHint: "The app will show this language where available.",
  savedAddresses: "Saved addresses",
  helpSupport: "Help & support",
  notifications: "Notifications",
  signOut: "Sign out",
  yourDetails: "Your details",
  name: "Name",
  namePlaceholder: "Your name",
  addYourName: "Add your name",
  preferredLanguage: "Preferred language",
  saveChanges: "Save changes",
  saving: "Saving…",
  changesSaved: "Changes saved",
  couldNotSave: "Could not save your changes.",
};

const hi: Dict = {
  continue: "आगे बढ़ें",
  cancel: "रद्द करें",
  retry: "फिर से",
  tryAgain: "फिर से कोशिश करें",
  loading: "लोड हो रहा है…",
  somethingWentWrong: "कुछ गड़बड़ हो गई",
  couldNotLoad: "इसे लोड नहीं कर सके। कनेक्शन जाँचें और फिर कोशिश करें।",
  offline: "आप ऑफ़लाइन हैं",
  backOnline: "फिर ऑनलाइन",
  language: "भाषा",
  english: "English",
  hindi: "हिन्दी",
  login: "लॉगिन",
  logout: "लॉग आउट",
  book: "बुक करें",
  // profile / settings
  profile: "प्रोफ़ाइल",
  appearance: "रूप-रंग",
  appearanceHint: "ऐप कैसा दिखे चुनें। ‘सिस्टम’ आपके डिवाइस की सेटिंग मानता है।",
  languageHint: "ऐप यह भाषा वहाँ दिखाएगा जहाँ उपलब्ध हो।",
  savedAddresses: "सहेजे गए पते",
  helpSupport: "सहायता",
  notifications: "सूचनाएँ",
  signOut: "साइन आउट",
  yourDetails: "आपका विवरण",
  name: "नाम",
  namePlaceholder: "आपका नाम",
  addYourName: "अपना नाम जोड़ें",
  preferredLanguage: "पसंदीदा भाषा",
  saveChanges: "बदलाव सहेजें",
  saving: "सहेजा जा रहा है…",
  changesSaved: "बदलाव सहेजे गए",
  couldNotSave: "आपके बदलाव सहेजे नहीं जा सके।",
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
