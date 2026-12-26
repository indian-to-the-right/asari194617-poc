import { ExternalLink, MapPin, RefreshCw } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  Linking,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { usePosts } from '@/features/feed/usePosts';
import { useSession } from '@/session';
import {
  Button,
  Card,
  Chip,
  IconButton,
  Row,
  State,
  ThemedText,
  useTheme,
} from '@/ui';

import { MapPreview } from './MapPreview';
import { groupPostsBySpot } from './postGroups';
import type { MapPoint } from './types';

const dateTime = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'short',
});

type PostMapProps = { onOpenSpot: (id: number) => void };

export function PostMapPane(props: PostMapProps) {
  const { user, token } = useSession();
  return <PostMapContent key={user?.id ?? 'guest'} token={token} {...props} />;
}

function PostMapContent({
  onOpenSpot,
  token,
}: PostMapProps & { token: string | null }) {
  const [selectedId, setSelectedId] = useState<number>();
  const { page, refresh, loadMore, retry } = usePosts(undefined, token, true);
  const { colors, spacing } = useTheme();
  const { height } = useWindowDimensions();
  const groups = useMemo(() => groupPostsBySpot(page.posts), [page.posts]);
  const spots = useMemo(() => groups.map((group) => group.spot), [groups]);
  const focused = groups.find((group) => group.spot.id === selectedId);
  const selected = focused ?? groups[0];
  const loading = page.phase === 'initial' || page.phase === 'refresh';

  return (
    <View style={{ gap: spacing.md }}>
      {selected ? (
        <>
          <MapPreview
            height={Math.min(330, Math.max(150, Math.round(height * 0.33)))}
            selectedSpot={selected.spot}
            focusedSpot={focused?.spot}
            spots={spots}
            onSelect={setSelectedId}
            fallback={
              <MapsLookup key={selected.spot.id} spot={selected.spot} />
            }
          />
          <Row style={styles.spreadRow}>
            <ThemedText accessibilityRole="header" variant="subheading">
              投稿がある場所を選ぶ
            </ThemedText>
            <IconButton
              disabled={page.phase !== 'idle'}
              icon={<RefreshCw color={colors.primary} size={18} />}
              label="地図の投稿を読み直す"
              onPress={refresh}
            />
          </Row>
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
          <Card>
            <ThemedText accessibilityRole="header" variant="heading">
              {selected.spot.name}
            </ThemedText>
            <ThemedText variant="small" tone="muted">
              投稿を{selected.posts.length}件表示しています
            </ThemedText>
            <Button
              label="スポットを見る"
              onPress={() => onOpenSpot(selected.spot.id)}
              variant="secondary"
            />
          </Card>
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
        <State
          title="場所が付いた投稿がありません"
          actionLabel="読み直す"
          onAction={refresh}
        />
      ) : null}
      {page.problem ? (
        <State
          title={page.problem.message}
          actionLabel="読み直す"
          onAction={retry}
        />
      ) : page.nextCursor !== null ? (
        <Button
          label="さらに投稿を読む"
          disabled={loading}
          loading={page.phase === 'more'}
          onPress={loadMore}
          variant="secondary"
        />
      ) : null}
    </View>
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
