// Dynamic Expo config. app.json holds the static base; this file layers on the
// native integration plugins whose configuration depends on the environment.
//
// Why a .js config: app.json cannot read environment variables, but the Android
// Google Maps key and the (optional) Firebase google-services.json must be fed
// from EXPO_PUBLIC_*/env at build time. Expo reads app.json first and passes it
// in as `config`; we extend it here. Everything degrades safely: with no keys
// the app still builds and runs, the map renders a "not configured" placeholder,
// and push/FCM is a no-op.
const fs = require("fs");
const path = require("path");

module.exports = ({ config }) => {
  const androidMapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY || "";
  const iosMapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_IOS_KEY || "";

  const basePlugins = config.plugins || [];

  // react-native-maps config plugin injects the native Google Maps key. Keep the
  // module linked even without a key (so a dev build still compiles); only pass
  // the key props when present, so an absent key is simply "unconfigured".
  const mapsPlugin =
    androidMapsKey || iosMapsKey
      ? [
          "react-native-maps",
          {
            ...(androidMapsKey ? { androidGoogleMapsApiKey: androidMapsKey } : {}),
            ...(iosMapsKey ? { iosGoogleMapsApiKey: iosMapsKey } : {}),
          },
        ]
      : "react-native-maps";

  const plugins = [
    ...basePlugins,
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "Allow Pandit Ji Express to use your location to find Panditjis near you and set your puja address.",
      },
    ],
    [
      "expo-notifications",
      {
        // Brand-tinted notification accent; icon left to the OS default when unset.
        color: "#9A1C24",
      },
    ],
    mapsPlugin,
  ];

  // Firebase/FCM for Android push: reference google-services.json only when the
  // file actually exists (it is absent in this repo). No file → no-op, no crash.
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, "google-services.json");
  const hasGoogleServices = fs.existsSync(googleServicesFile);

  return {
    ...config,
    plugins,
    android: {
      ...(config.android || {}),
      ...(hasGoogleServices ? { googleServicesFile } : {}),
    },
  };
};
