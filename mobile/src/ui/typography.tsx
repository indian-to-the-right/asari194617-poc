import { StyleSheet, Text, type TextProps } from 'react-native';

import { useTheme } from './useTheme';

const typeStyles = StyleSheet.create({
  title: {
    fontSize: 30,
    lineHeight: 39,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  heading: { fontSize: 22, lineHeight: 30, fontWeight: '800' },
  subheading: { fontSize: 17, lineHeight: 24, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 23, fontWeight: '400' },
  small: { fontSize: 13, lineHeight: 20, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
});

type TextTone = 'default' | 'muted' | 'primary' | 'danger' | 'onPrimary';

type ThemedTextProps = TextProps & {
  variant?: keyof typeof typeStyles;
  tone?: TextTone;
};

export function ThemedText({
  variant = 'body',
  tone = 'default',
  style,
  ...props
}: ThemedTextProps) {
  const { colors } = useTheme();
  const tones: Record<TextTone, string> = {
    default: colors.text,
    muted: colors.mutedText,
    primary: colors.primary,
    danger: colors.danger,
    onPrimary: colors.onPrimary,
  };

  return (
    <Text
      {...props}
      style={[typeStyles[variant], { color: tones[tone] }, style]}
    />
  );
}
