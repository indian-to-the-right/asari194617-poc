const iosGoogleMapsApiKey = process.env.GOOGLE_MAPS_IOS_API_KEY;
const androidGoogleMapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
const easProjectId = process.env.EXPO_PROJECT_ID;
const associatedDomain =
  process.env.EXPO_ASSOCIATED_DOMAIN ?? 'api.geek-poc.asari194617.com';

if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/i.test(associatedDomain)) {
  throw new Error(
    'EXPO_ASSOCIATED_DOMAIN must be a host name without a scheme or path.',
  );
}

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
    associatedDomains: [
      `applinks:${associatedDomain}`,
      `webcredentials:${associatedDomain}`,
    ],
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
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          '現在地を地図に表示し、近くの投稿やスポットを案内するために、アプリを使用中に位置情報を利用します。',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        locationFullAccuracyPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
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
