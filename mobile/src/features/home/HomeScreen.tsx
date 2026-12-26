import { Route } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FeedScreen } from '@/features/feed';
import { PostMapPane } from '@/features/map';
import { IconButton, ScreenHeader, SectionTabs, useTheme } from '@/ui';

const tabs = [
  { value: 'timeline', label: '投稿を読む' },
  { value: 'map', label: '地図で見る' },
] as const;

type ViewMode = (typeof tabs)[number]['value'];

export function HomeScreen({
  onOpenSpot,
  onRequireAccount,
  onOpenRoutes,
}: {
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
  onOpenRoutes: () => void;
}) {
  const { colors, spacing } = useTheme();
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
        <SectionTabs tabs={tabs} selected={mode} onSelect={select} />
      </View>
      <View style={[styles.flex, mode !== 'timeline' && styles.hidden]}>
        <FeedScreen
          embedded
          onOpenSpot={onOpenSpot}
          onRequireAccount={onRequireAccount}
        />
      </View>
      {mapOpened ? (
        <ScrollView
          style={[styles.flex, mode !== 'map' && styles.hidden]}
          contentInsetAdjustmentBehavior="always"
          contentContainerStyle={[styles.map, { padding: spacing.lg }]}
        >
          <PostMapPane onOpenSpot={onOpenSpot} />
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
  top: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  map: { width: '100%', maxWidth: 720, alignSelf: 'center' },
});
