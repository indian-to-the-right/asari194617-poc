import { Stack } from 'expo-router';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
} from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';

import { FavoriteProvider } from '@/features/favorites';
import { DraftProvider } from '@/features/feed/DraftProvider';
import { RiderLocationProvider } from '@/features/location';
import { SessionProvider } from '@/session';
import { useTheme } from '@/ui';

export default function RootLayout() {
  const { colors, isDark } = useTheme();
  const baseTheme = isDark ? DarkTheme : DefaultTheme;

  return (
    <ThemeProvider
      value={{
        ...baseTheme,
        colors: {
          ...baseTheme.colors,
          background: colors.background,
          border: colors.border,
          card: colors.surface,
          primary: colors.primary,
          text: colors.text,
        },
      }}
    >
      <SessionProvider>
        <FavoriteProvider>
          <DraftProvider>
            <RiderLocationProvider>
              <StatusBar style={isDark ? 'light' : 'dark'} />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.background },
                }}
              >
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="spots/[id]" />
                <Stack.Screen name="map" />
                <Stack.Screen name="routes" />
                <Stack.Screen name="onboarding" />
                <Stack.Screen name="auth/start" />
                <Stack.Screen name="auth/verify" />
              </Stack>
            </RiderLocationProvider>
          </DraftProvider>
        </FavoriteProvider>
      </SessionProvider>
    </ThemeProvider>
  );
}
