import { useId, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

import { Button } from './controls';
import { ThemedText } from './typography';
import { useTheme } from './useTheme';

const styles = StyleSheet.create({
  input: { borderWidth: 1, fontSize: 16, minHeight: 44 },
  multiline: { minHeight: 112, textAlignVertical: 'top' },
  state: { alignItems: 'center', justifyContent: 'center' },
  centered: { textAlign: 'center' },
});

type TextFieldProps = TextInputProps & { label?: string; error?: string };

export function TextField({
  label,
  error,
  multiline = false,
  onBlur,
  onFocus,
  style,
  accessibilityLabel = label,
  ...props
}: TextFieldProps) {
  const messageId = useId();
  const errorId = Platform.OS === 'web' && error ? messageId : undefined;
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const border = focused ? colors.primary : colors.inputBorder;

  return (
    <View style={{ gap: spacing.xs }}>
      {label ? <ThemedText variant="caption">{label}</ThemedText> : null}
      <TextInput
        {...props}
        accessibilityLabel={accessibilityLabel}
        aria-describedby={errorId}
        aria-invalid={errorId ? true : undefined}
        multiline={multiline}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        placeholderTextColor={colors.mutedText}
        selectionColor={colors.primary}
        style={[
          styles.input,
          multiline && styles.multiline,
          {
            backgroundColor: colors.surface,
            borderColor: error ? colors.danger : border,
            borderRadius: radius.md,
            color: colors.text,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm,
          },
          style,
        ]}
      />
      {error ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          id={errorId}
          tone="danger"
          variant="small"
        >
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

type StateProps = {
  title: string;
  message?: string;
  loading?: boolean;
  actionLabel?: string;
  onAction?: () => void;
};

export function State({
  title,
  message,
  loading = false,
  actionLabel,
  onAction,
}: StateProps) {
  const { colors, spacing } = useTheme();

  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.state, { gap: spacing.sm, padding: spacing.xl }]}
    >
      {loading ? <ActivityIndicator color={colors.primary} /> : null}
      <ThemedText style={styles.centered} variant="subheading">
        {title}
      </ThemedText>
      {message ? (
        <ThemedText style={styles.centered} tone="muted">
          {message}
        </ThemedText>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} variant="secondary" />
      ) : null}
    </View>
  );
}
