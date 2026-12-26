import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { ThemedText } from './typography';
import { useTheme } from './useTheme';

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    borderWidth: 1,
  },
  pressed: { opacity: 0.76 },
  iconOnly: { minWidth: 44 },
  caption: { fontWeight: '700' },
  label: { flexShrink: 1, textAlign: 'center', fontWeight: '700' },
  chip: { alignSelf: 'flex-start' },
  staticChip: { minHeight: 28 },
});

type ControlProps = {
  label: string;
  onPress: NonNullable<PressableProps['onPress']>;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

type ButtonProps = ControlProps & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: ReactNode;
  loading?: boolean;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled = false,
  loading = false,
  style,
  testID,
}: ButtonProps) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const palette = {
    primary: {
      background: colors.primary,
      foreground: colors.onPrimary,
      border: colors.primary,
    },
    secondary: {
      background: colors.surface,
      foreground: colors.text,
      border: colors.border,
    },
    ghost: {
      background: 'transparent',
      foreground: colors.primary,
      border: 'transparent',
    },
    danger: {
      background: colors.dangerSubtle,
      foreground: colors.danger,
      border: colors.danger,
    },
  }[variant];
  const foreground = disabled ? colors.mutedText : palette.foreground;

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: disabled || loading }}
      disabled={disabled || loading}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: disabled ? colors.disabled : palette.background,
          borderColor: focused ? colors.text : palette.border,
          borderRadius: radius.md,
          gap: spacing.sm,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
        },
        pressed && styles.pressed,
        style,
      ]}
      testID={testID}
    >
      {loading ? <ActivityIndicator color={foreground} /> : icon}
      <ThemedText style={[styles.label, { color: foreground }]}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

type IconButtonProps = ControlProps & {
  icon: ReactNode;
  variant?: 'filled' | 'ghost' | 'plain';
};

export function IconButton({
  label,
  onPress,
  icon,
  variant = 'ghost',
  disabled = false,
  style,
  testID,
}: IconButtonProps) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const backgrounds = {
    filled: colors.primarySubtle,
    ghost: colors.surface,
    plain: 'transparent',
  };
  const idleBorder = variant === 'ghost' ? colors.border : 'transparent';

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        styles.iconOnly,
        {
          backgroundColor: backgrounds[variant],
          borderColor: focused ? colors.primary : idleBorder,
          borderRadius: radius.pill,
          padding: spacing.sm,
        },
        (pressed || disabled) && styles.pressed,
        style,
      ]}
      testID={testID}
    >
      {icon}
    </Pressable>
  );
}

type ChipProps = Pick<ControlProps, 'label' | 'style' | 'testID'> & {
  selected?: boolean;
  onPress?: ControlProps['onPress'];
  icon?: ReactNode;
};

export function Chip({
  label,
  selected,
  onPress,
  icon,
  style,
  testID,
}: ChipProps) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const idleBorder = selected ? colors.primary : 'transparent';
  const shape: ViewStyle = {
    backgroundColor: selected ? colors.primarySubtle : colors.surfaceSubtle,
    borderColor: focused ? colors.text : idleBorder,
    borderRadius: radius.pill,
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  };
  const contents = (
    <>
      {icon}
      <ThemedText
        style={styles.caption}
        tone={selected ? 'primary' : 'default'}
        variant="caption"
      >
        {label}
      </ThemedText>
    </>
  );

  if (!onPress) {
    return (
      <View
        style={[styles.button, styles.chip, styles.staticChip, shape, style]}
        testID={testID}
      >
        {contents}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      aria-pressed={Platform.OS === 'web' ? selected : undefined}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        styles.chip,
        shape,
        pressed && styles.pressed,
        style,
      ]}
      testID={testID}
    >
      {contents}
    </Pressable>
  );
}
