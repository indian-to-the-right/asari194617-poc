import type { ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { useScrollRefresh } from './refresh';
import { ThemedText } from './typography';
import { useTheme } from './useTheme';

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  screenTitle: { flex: 1 },
});

type ScreenProps = {
  children: ReactNode;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  edges?: readonly Edge[];
  contentInsetAdjustmentBehavior?: ScrollViewProps['contentInsetAdjustmentBehavior'];
  refreshControl?: ScrollViewProps['refreshControl'];
  onRefresh?: () => void;
  refreshing?: boolean;
};

export function Screen({
  children,
  scroll = true,
  style,
  contentStyle,
  edges,
  contentInsetAdjustmentBehavior,
  refreshControl,
  onRefresh,
  refreshing,
}: ScreenProps) {
  const { colors, spacing } = useTheme();
  const scrollRefresh = useScrollRefresh(onRefresh, refreshing);
  const content = [
    styles.content,
    { padding: spacing.lg, gap: spacing.lg },
    contentStyle,
  ];

  return (
    <SafeAreaView
      collapsable={false}
      edges={edges}
      style={[styles.screen, { backgroundColor: colors.background }, style]}
    >
      {scroll ? (
        <ScrollView
          {...scrollRefresh}
          contentContainerStyle={content}
          contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={refreshControl ?? scrollRefresh.refreshControl}
          style={[styles.screen, scrollRefresh.style]}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.screen, ...content]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

type ScreenHeaderProps = { title: string; action?: ReactNode };

export function ScreenHeader({ title, action }: ScreenHeaderProps) {
  const { spacing } = useTheme();

  return (
    <Row style={{ gap: spacing.md }}>
      <ThemedText
        accessibilityRole="header"
        style={styles.screenTitle}
        variant="title"
      >
        {title}
      </ThemedText>
      {action}
    </Row>
  );
}

export function Row({ style, ...props }: ViewProps) {
  const { spacing } = useTheme();
  return <View {...props} style={[styles.row, { gap: spacing.sm }, style]} />;
}

export function Card({ style, ...props }: ViewProps) {
  const { colors, radius, spacing } = useTheme();

  return (
    <View
      {...props}
      style={[
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radius.lg,
          borderWidth: StyleSheet.hairlineWidth,
          gap: spacing.sm,
          padding: spacing.lg,
        },
        style,
      ]}
    />
  );
}
