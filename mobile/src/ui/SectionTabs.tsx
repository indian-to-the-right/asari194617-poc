import { Fragment, type ReactElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from './typography';
import { useTheme } from './useTheme';

type Tab<Value extends string> = { value: Value; label: string };

export function SectionTabs<Value extends string>({
  selected,
  tabs,
  onSelect,
  wrapTab,
}: {
  selected: Value;
  tabs: readonly Tab<Value>[];
  onSelect: (value: Value) => void;
  wrapTab?: (value: Value, tab: ReactElement) => ReactElement;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.tabs, { borderColor: colors.border }]}
    >
      {tabs.map(({ value, label }) => {
        const active = value === selected;
        const tab = (
          <Pressable
            accessibilityRole="tab"
            aria-selected={active}
            onPress={() => onSelect(value)}
            style={[
              styles.tab,
              { borderBottomColor: active ? colors.primary : 'transparent' },
            ]}
          >
            <ThemedText variant="body" tone={active ? 'primary' : 'muted'}>
              {label}
            </ThemedText>
          </Pressable>
        );
        return <Fragment key={value}>{wrapTab?.(value, tab) ?? tab}</Fragment>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
  },
});
