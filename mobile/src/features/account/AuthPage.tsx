import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';

import { Screen, ThemedText } from '../../ui';

const tabEdges = ['top', 'left', 'right'] as const;
const styles = StyleSheet.create({
  expand: { flex: 1 },
  content: { maxWidth: 480 },
});

export function AuthPage({
  children,
  tab = false,
  onRefresh,
  refreshing,
}: {
  children: ReactNode;
  tab?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.expand}
    >
      <Screen
        contentStyle={styles.content}
        edges={tab ? tabEdges : undefined}
        onRefresh={onRefresh}
        refreshing={refreshing}
      >
        {children}
      </Screen>
    </KeyboardAvoidingView>
  );
}

export function AuthError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <ThemedText
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      tone="danger"
      variant="small"
    >
      {message}
    </ThemedText>
  );
}
