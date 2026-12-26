const iosGoogleMapsApiKey = process.env.GOOGLE_MAPS_IOS_API_KEY;
const androidGoogleMapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
const easProjectId = process.env.EXPO_PROJECT_ID;

module.exports = {
  name: 'よりみちライド',
  slug: 'yorimichi-ride',
  scheme: 'yorimichi-ride',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  ...(process.env.EXPO_OWNER ? { owner: process.env.EXPO_OWNER } : {}),
  ios: {
    bundleIdentifier: 'com.asari194617.geekpoc',
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: 'com.asari194617.geekpoc',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#194DB6',
    },
  },
  web: { output: 'single', favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-secure-store',
    ...(iosGoogleMapsApiKey || androidGoogleMapsApiKey
      ? [
          [
            'react-native-maps',
            { iosGoogleMapsApiKey, androidGoogleMapsApiKey },
          ],
        ]
      : []),
  ],
  extra: {
    googleMapsIosEnabled: Boolean(iosGoogleMapsApiKey),
    googleMapsAndroidEnabled: Boolean(androidGoogleMapsApiKey),
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
  },
};
