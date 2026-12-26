import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import {
  Children,
  Fragment,
  isValidElement,
  useState,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet, View, type PressableProps } from 'react-native';

import { Card } from './layout';
import { ThemedText } from './typography';
import { useTheme } from './useTheme';

const styles = StyleSheet.create({
  group: { gap: 0, overflow: 'hidden', padding: 0 },
  divider: { height: StyleSheet.hairlineWidth },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 2,
  },
  text: { flex: 1 },
});

export function SettingsGroup({ children }: { children: ReactNode }) {
  const { colors, spacing } = useTheme();
  const dividerStyle = [
    styles.divider,
    { backgroundColor: colors.border, marginHorizontal: spacing.lg },
  ];

  return (
    <Card style={styles.group}>
      {Children.toArray(children).map((child, index) => (
        <Fragment key={isValidElement(child) ? (child.key ?? index) : index}>
          {index > 0 ? <View aria-hidden style={dividerStyle} /> : null}
          {child}
        </Fragment>
      ))}
    </Card>
  );
}

type SettingsRowProps = {
  label: string;
  detail?: string;
  icon?: ReactNode;
  onPress: NonNullable<PressableProps['onPress']>;
  expanded?: boolean;
};

export function SettingsRow({
  label,
  detail,
  icon,
  onPress,
  expanded,
}: SettingsRowProps) {
  const { colors, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const Chevron =
    expanded === undefined ? ChevronRight : expanded ? ChevronUp : ChevronDown;

  return (
    <Pressable
      accessibilityLabel={detail ? `${label}、${detail}` : label}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
          borderColor: focused ? colors.primary : 'transparent',
          gap: spacing.md,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
        },
      ]}
    >
      {icon ? (
        <View
          accessibilityElementsHidden
          aria-hidden
          importantForAccessibility="no-hide-descendants"
        >
          {icon}
        </View>
      ) : null}
      <View style={styles.text}>
        <ThemedText variant="subheading">{label}</ThemedText>
        {detail ? (
          <ThemedText variant="small" tone="muted">
            {detail}
          </ThemedText>
        ) : null}
      </View>
      <Chevron aria-hidden color={colors.mutedText} size={20} />
    </Pressable>
  );
}
