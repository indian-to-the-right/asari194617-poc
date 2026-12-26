import { Map } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Keyboard, RefreshControl, ScrollView, View } from 'react-native';

import { api, messageForError, type Spot, type SpotCategory } from '@/api';
import { useSession } from '@/session';
import {
  Button,
  Chip,
  IconButton,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useTheme,
} from '@/ui';

import { SpotCard } from './SpotCard';
import { SpotSearch } from './SpotSearch';
import { useSpotSearch } from './useSpotSearch';

type DiscoverScreenProps = {
  onOpenSpot: (id: number) => void;
  onOpenMap: () => void;
  onRequireAccount: () => void;
};

const filters: readonly { category?: SpotCategory; label: string }[] = [
  { label: 'すべて見る' },
  { category: 'viewpoint', label: '景色を楽しむ' },
  { category: 'cafe', label: 'カフェに寄る' },
  { category: 'rest', label: '休憩する' },
  { category: 'onsen', label: '温泉に入る' },
];

export function DiscoverScreen(props: DiscoverScreenProps) {
  const { status, token } = useSession();
  if (status === 'loading') {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <State title="寄り道先を読み込んでいます" loading />
      </Screen>
    );
  }

  return <DiscoverContent {...props} token={token} />;
}

function DiscoverContent({
  token,
  onOpenSpot,
  onOpenMap,
  onRequireAccount,
}: DiscoverScreenProps & { token: string | null }) {
  const { colors, spacing } = useTheme();
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<SpotCategory>();
  const [saveUpdates, setSaveUpdates] = useState<
    Record<number, { pending: boolean; error?: string }>
  >({});
  const activeSaves = useRef(new Set<number>());
  const results = useSpotSearch(searchQuery, category, token);
  const hasFilters = Boolean(searchQuery || category);

  function search(query: string) {
    if (query && query === searchQuery) {
      results.refresh();
    } else {
      setSearchQuery(query);
    }
  }

  async function changeFavorite(spot: Spot) {
    if (!token) {
      onRequireAccount();
      return;
    }
    if (activeSaves.current.has(spot.id)) return;
    activeSaves.current.add(spot.id);
    setSaveUpdates((previous) => ({
      ...previous,
      [spot.id]: { pending: true },
    }));
    try {
      await api.setFavorite(spot.id, !spot.saved, token);
      results.setSaved(spot.id, !spot.saved, token);
      setSaveUpdates((previous) => ({
        ...previous,
        [spot.id]: { pending: false },
      }));
    } catch (error) {
      setSaveUpdates((previous) => ({
        ...previous,
        [spot.id]: {
          pending: false,
          error: messageForError(error, '保存した状態を更新できませんでした。'),
        },
      }));
    } finally {
      activeSaves.current.delete(spot.id);
    }
  }

  return (
    <Screen
      edges={['top', 'left', 'right']}
      refreshControl={
        <RefreshControl
          colors={[colors.primary]}
          enabled={!searching}
          onRefresh={searching ? undefined : results.refresh}
          refreshing={!searching && results.pending === 'refresh'}
          tintColor={colors.primary}
        />
      }
    >
      <ScreenHeader
        title="寄り道を探す"
        action={
          <IconButton
            label="地図で見る"
            icon={<Map color={colors.primary} size={22} />}
            onPress={() => {
              Keyboard.dismiss();
              onOpenMap();
            }}
            variant="filled"
          />
        }
      />
      <SpotSearch
        active={searching}
        onActiveChange={setSearching}
        onSearch={search}
        query={searchQuery}
      />
      <View
        accessibilityElementsHidden={searching}
        importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'}
        style={{ display: searching ? 'none' : 'flex', gap: spacing.lg }}
      >
        <ScrollView
          horizontal
          accessibilityLabel="寄り道先を種類で絞り込む"
          contentContainerStyle={{ gap: spacing.sm }}
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
        >
          {filters.map((filter) => (
            <Chip
              key={filter.label}
              label={filter.label}
              selected={category === filter.category}
              onPress={() => {
                setCategory(filter.category);
                Keyboard.dismiss();
              }}
            />
          ))}
        </ScrollView>
        {results.pending === 'initial' ? (
          <State title="寄り道先を読み込んでいます" loading />
        ) : null}
        {results.error && results.spots.length === 0 ? (
          <State
            title="寄り道先を読み込めませんでした"
            message={results.error}
            actionLabel="もう一度読み込む"
            onAction={results.refresh}
          />
        ) : null}
        {!results.pending && !results.error && results.spots.length === 0 ? (
          <State
            title="寄り道先が見つかりませんでした"
            message={
              hasFilters
                ? '地名や絞り込みの条件を変えてお試しください。'
                : undefined
            }
            actionLabel={hasFilters ? 'すべて見る' : undefined}
            onAction={() => {
              setCategory(undefined);
              setSearchQuery('');
            }}
          />
        ) : null}
        {results.spots.map((spot, index) => (
          <SpotCard
            key={spot.id}
            spot={spot}
            featured={index === 0}
            loadPhoto={index < 3}
            onOpen={() => {
              Keyboard.dismiss();
              onOpenSpot(spot.id);
            }}
            onToggleSaved={() => void changeFavorite(spot)}
            saveBusy={saveUpdates[spot.id]?.pending}
            saveError={saveUpdates[spot.id]?.error}
          />
        ))}
        {results.error && results.spots.length > 0 ? (
          <ThemedText accessibilityRole="alert" tone="danger" variant="small">
            {results.error}
          </ThemedText>
        ) : null}
        {results.nextCursor !== null ? (
          <Button
            label="さらに見る"
            variant="secondary"
            loading={results.pending === 'more'}
            disabled={results.pending !== null}
            onPress={results.loadMore}
          />
        ) : null}
      </View>
    </Screen>
  );
}
