import { useIsFocused } from 'expo-router/react-navigation';
import { Route } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FeedScreen } from '@/features/feed';
import { PostMapPane } from '@/features/map';
import { GuideAnchor } from '@/features/onboarding';
import { IconButton, ScreenHeader, SectionTabs, useTheme } from '@/ui';

const tabs = [
  { value: 'timeline', label: '投稿' },
  { value: 'map', label: '地図' },
] as const;

type ViewMode = (typeof tabs)[number]['value'];

export function HomeScreen({
  onOpenSpot,
  onRequireAccount,
  onOpenRoutes,
  onExpandPostMap,
}: {
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
  onOpenRoutes: () => void;
  onExpandPostMap: (spotId?: number) => void;
}) {
  const { colors, spacing } = useTheme();
  const focused = useIsFocused();
  const [mode, setMode] = useState<ViewMode>('timeline');
  const [mapOpened, setMapOpened] = useState(false);

  function select(next: ViewMode) {
    if (next === 'map') setMapOpened(true);
    setMode(next);
  }

  return (
    <SafeAreaView
      edges={['left', 'right', 'top']}
      style={[styles.flex, { backgroundColor: colors.background }]}
    >
      <View
        style={[
          styles.top,
          { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
        ]}
      >
        <ScreenHeader
          title="よりみちライド"
          action={
            <IconButton
              label="よく使うルートを開く"
              icon={<Route color={colors.primary} size={22} />}
              onPress={onOpenRoutes}
            />
          }
        />
        <SectionTabs
          tabs={tabs}
          selected={mode}
          onSelect={select}
          wrapTab={(value, tab) =>
            value === 'map' ? (
              <GuideAnchor target="home-map-switch" style={styles.flex}>
                {tab}
              </GuideAnchor>
            ) : (
              tab
            )
          }
        />
      </View>
      <View style={[styles.flex, mode !== 'timeline' && styles.hidden]}>
        <FeedScreen
          active={focused && mode === 'timeline'}
          embedded
          onOpenSpot={onOpenSpot}
          onRequireAccount={onRequireAccount}
        />
      </View>
      {mapOpened ? (
        <View style={[styles.flex, mode !== 'map' && styles.hidden]}>
          <PostMapPane
            active={focused && mode === 'map'}
            onExpand={onExpandPostMap}
            onOpenSpot={onOpenSpot}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
  top: { width: '100%', maxWidth: 720, alignSelf: 'center' },
});
