import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useState,
  type ReactNode,
} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
} from 'react-native';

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
  panel: { borderTopWidth: StyleSheet.hairlineWidth, borderStartWidth: 3 },
  hidden: { display: 'none' },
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
  panel?: ReactNode;
};

export function SettingsRow({
  label,
  detail,
  icon,
  onPress,
  expanded,
  panel,
}: SettingsRowProps) {
  const { colors, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const panelId = useId();
  const panelReference =
    panel != null && Platform.OS === 'web'
      ? { 'aria-controls': panelId }
      : undefined;
  const Chevron =
    expanded === undefined ? ChevronRight : expanded ? ChevronUp : ChevronDown;

  return (
    <>
      <Pressable
        {...panelReference}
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
            backgroundColor:
              pressed || expanded ? colors.primarySubtle : 'transparent',
            opacity: pressed ? 0.8 : 1,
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
      {panel != null ? (
        <View
          accessibilityElementsHidden={!expanded}
          aria-hidden={!expanded}
          importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
          nativeID={panelId}
          style={[
            styles.panel,
            {
              backgroundColor: colors.surfaceSubtle,
              borderTopColor: colors.border,
              borderStartColor: colors.primary,
              gap: spacing.md,
              padding: spacing.md,
            },
            !expanded && styles.hidden,
          ]}
        >
          {panel}
        </View>
      ) : null}
    </>
  );
}
