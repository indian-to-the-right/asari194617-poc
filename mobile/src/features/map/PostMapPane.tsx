import { ExternalLink, MapPin } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet } from 'react-native';

import { usePosts } from '@/features/feed/usePosts';
import { useSession } from '@/session';
import {
  Button,
  Card,
  Chip,
  refreshInstruction,
  Row,
  State,
  ThemedText,
  useTheme,
} from '@/ui';

import { MapWorkspace } from './MapWorkspace';
import { groupPostsBySpot } from './postGroups';
import type { MapPoint } from './types';

const dateTime = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'short',
});
type PostMapProps = {
  onOpenSpot: (id: number) => void;
  onBack?: () => void;
  onExpand?: (selectedSpotId?: number) => void;
  initiallyFullScreen?: boolean;
  initialSpotId?: number;
  active?: boolean;
};

export function PostMapPane(props: PostMapProps) {
  const { user, token } = useSession();
  return (
    <PostMapContent
      key={`${user?.id ?? 'guest'}:${props.initialSpotId ?? ''}`}
      token={token}
      {...props}
    />
  );
}

function PostMapContent({
  onOpenSpot,
  onBack,
  onExpand,
  initiallyFullScreen,
  initialSpotId,
  active = true,
  token,
}: PostMapProps & { token: string | null }) {
  const [selectedId, setSelectedId] = useState(initialSpotId);
  const { page, loadMore, retry } = usePosts(undefined, token, true, {
    active,
  });
  const { colors, spacing } = useTheme();
  const groups = useMemo(() => groupPostsBySpot(page.posts), [page.posts]);
  const spots = useMemo(() => groups.map((group) => group.spot), [groups]);
  const focused = groups.find((group) => group.spot.id === selectedId);
  const selected = focused ?? groups[0];
  const loading = page.phase === 'initial' || page.phase === 'refresh';

  return (
    <MapWorkspace
      drawerTitle={selected?.spot.name ?? '場所が付いた投稿'}
      drawerSummary={
        selected
          ? `投稿を${selected.posts.length}件表示しています`
          : page.problem?.message
      }
      selectedSpot={selected?.spot}
      focusedSpot={focused?.spot}
      spots={spots}
      onSelect={setSelectedId}
      fallback={
        selected ? (
          <MapsLookup key={selected.spot.id} spot={selected.spot} />
        ) : undefined
      }
      onBack={onBack}
      onExpand={onExpand}
      initiallyFullScreen={initiallyFullScreen}
      onRefresh={retry}
      refreshing={page.phase === 'refresh'}
    >
      {selected ? (
        <>
          <ThemedText accessibilityRole="header" variant="subheading">
            投稿がある場所を選ぶ
          </ThemedText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.sm }}
          >
            {groups.map(({ spot }) => (
              <Chip
                key={spot.id}
                label={spot.markerLabel ?? spot.name}
                selected={selected.spot.id === spot.id}
                onPress={() => setSelectedId(spot.id)}
                icon={<MapPin color={colors.primary} size={15} />}
              />
            ))}
          </ScrollView>
          <Button
            label="スポットを見る"
            onPress={() => onOpenSpot(selected.spot.id)}
            variant="secondary"
          />
          {selected.posts.map((post) => {
            const postedAt = new Date(post.created_at);
            return (
              <Card key={post.id}>
                <Row style={styles.spreadRow}>
                  <ThemedText variant="subheading">
                    {post.author.display_name}
                  </ThemedText>
                  {Number.isNaN(postedAt.getTime()) ? null : (
                    <ThemedText variant="caption" tone="muted">
                      {dateTime.format(postedAt)}
                    </ThemedText>
                  )}
                </Row>
                <ThemedText selectable>{post.body}</ThemedText>
              </Card>
            );
          })}
        </>
      ) : loading ? (
        <State loading title="場所が付いた投稿を読み込んでいます" />
      ) : !page.problem ? (
        <State title="場所が付いた投稿がありません" />
      ) : null}
      {page.problem ? (
        <State title={page.problem.message} message={refreshInstruction()} />
      ) : page.nextCursor !== null ? (
        <Button
          label="さらに投稿を読む"
          disabled={loading}
          loading={page.phase === 'more'}
          onPress={loadMore}
          variant="secondary"
        />
      ) : null}
    </MapWorkspace>
  );
}

function MapsLookup({ spot }: { spot: MapPoint }) {
  const { colors } = useTheme();
  const [failed, setFailed] = useState(false);
  const query = encodeURIComponent(`${spot.latitude},${spot.longitude}`);

  async function openMaps() {
    setFailed(false);
    try {
      await Linking.openURL(
        `https://www.google.com/maps/search/?api=1&query=${query}`,
      );
    } catch {
      setFailed(true);
    }
  }

  return (
    <Card>
      <ThemedText variant="small" tone="muted">
        {spot.name}の位置を外部地図で確認できます。
      </ThemedText>
      <Button
        icon={<ExternalLink color={colors.primary} size={16} />}
        label="Google マップで開く"
        onPress={() => void openMaps()}
        variant="secondary"
      />
      {failed ? (
        <ThemedText accessibilityRole="alert" tone="danger">
          地図を開けませんでした。もう一度お試しください。
        </ThemedText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  spreadRow: { flexWrap: 'wrap', justifyContent: 'space-between' },
});
