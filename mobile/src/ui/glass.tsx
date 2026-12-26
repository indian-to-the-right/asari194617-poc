import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from 'expo-glass-effect';
import { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type ViewProps,
} from 'react-native';

import { useTheme } from './useTheme';

type GlassSurfaceProps = ViewProps & { interactive?: boolean };

export function GlassSurface({
  interactive = false,
  style,
  ...props
}: GlassSurfaceProps) {
  const { colors, isDark, radius } = useTheme();
  const [reduceTransparency, setReduceTransparency] = useState(true);

  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return;
    }

    let receivedUpdate = false;
    let active = true;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (reduced) => {
        receivedUpdate = true;
        setReduceTransparency(reduced);
      },
    );
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((reduced) => {
        if (active && !receivedUpdate) {
          setReduceTransparency(reduced);
        }
      })
      .catch(() => {
        // Keep the opaque surface if the accessibility preference cannot be read.
      });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const shape = { borderRadius: radius.xl };
  if (
    Platform.OS === 'ios' &&
    !reduceTransparency &&
    isLiquidGlassAvailable() &&
    isGlassEffectAPIAvailable()
  ) {
    return (
      <GlassView
        {...props}
        colorScheme={isDark ? 'dark' : 'light'}
        glassEffectStyle="regular"
        isInteractive={interactive}
        style={[shape, style]}
      />
    );
  }

  return (
    <View
      {...props}
      style={[
        shape,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: StyleSheet.hairlineWidth,
        },
        style,
      ]}
    />
  );
}
