import { useIsFocused } from 'expo-router';
import { Pencil } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  FlatList,
  Platform,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api, messageForError, type Post } from '@/api';
import { nearbyQuery, useRiderLocation } from '@/features/location';
import { GuideAnchor } from '@/features/onboarding';
import { useSession } from '@/session';
import {
  Button,
  Chip,
  GlassSurface,
  IconButton,
  refreshInstruction,
  Row,
  Screen,
  State,
  ThemedText,
  useScrollRefresh,
  useTheme,
} from '@/ui';

import { useDraftRecovery } from './DraftProvider';
import { NearbySpots } from './NearbySpots';
import { PostCard } from './PostCard';
import { PostDialog, type PostAction } from './PostDialog';
import { initialPage } from './postPage';
import { usePosts } from './usePosts';

const styles = StyleSheet.create({
  content: { flex: 1, padding: 0, gap: 0 },
  toolbar: { flexWrap: 'wrap' },
  fab: { position: 'absolute', zIndex: 1 },
  fabButton: { minHeight: 56, minWidth: 56 },
  spotHeader: { justifyContent: 'space-between', flexWrap: 'wrap' },
});
const keepPosition = { minIndexForVisible: 0, autoscrollToTopThreshold: 24 };

type FeedProps = {
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
  header?: ReactNode;
  embedded?: boolean;
  active?: boolean;
};
type PostsProps = Omit<FeedProps, 'onOpenSpot'> & {
  onOpenSpot?: FeedProps['onOpenSpot'];
  spotId?: number;
  spotName?: string;
  refreshRevision?: number;
};

function Posts({
  spotId,
  spotName,
  onOpenSpot,
  onRequireAccount,
  header,
  embedded = false,
  active = true,
  refreshRevision,
}: PostsProps) {
  const { colors, radius, spacing } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { status, user, token } = useSession();
  const location = useRiderLocation();
  const focused = useIsFocused();
  const timeline = spotId === undefined;
  const [nearbySelected, setNearbySelected] = useState(false);
  const [spotsRevision, setSpotsRevision] = useState(0);
  const nearby = useMemo(
    () =>
      nearbySelected && location.coordinates
        ? nearbyQuery(location.coordinates)
        : undefined,
    [location.coordinates, nearbySelected],
  );
  const locationRequired = nearbySelected && !nearby;
  const ready = active && !locationRequired;
  const {
    page: postPage,
    loadMore,
    retry,
    prepend,
    remove,
    setLiked,
  } = usePosts(spotId, token, false, { active: ready, nearby });
  const page = locationRequired ? initialPage : postPage;
  const lastRevision = useRef(refreshRevision);
  useEffect(() => {
    if (lastRevision.current === refreshRevision) return;
    lastRevision.current = refreshRevision;
    retry();
  }, [refreshRevision, retry]);

  function reload() {
    retry();
    if (nearby) setSpotsRevision((revision) => revision + 1);
  }

  const refreshProps = useScrollRefresh(
    ready ? reload : undefined,
    page.phase === 'refresh',
  );
  const recovery = useDraftRecovery();
  const draft = timeline && focused && active ? recovery.draft : null;
  const [dialog, setDialog] = useState<PostAction | null>(null);
  const [likesInFlight, setLikesInFlight] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const likeRequests = useRef(new Set<number>());
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  function open(action: PostAction) {
    if (!token) {
      onRequireAccount();
      return;
    }
    setNotice(null);
    setDialog(action);
  }

  async function toggleLike(post: Post) {
    if (!token) {
      onRequireAccount();
      return;
    }
    const pending = likeRequests.current;
    if (pending.has(post.id)) return;
    const liked = !post.liked;
    pending.add(post.id);
    setLikesInFlight(new Set(pending));
    setNotice(null);
    try {
      await api.setLike(post.id, liked, token);
      setLiked(post.id, liked);
    } catch (error) {
      setNotice({
        text: messageForError(error, 'いいねを更新できませんでした。'),
        error: true,
      });
    } finally {
      pending.delete(post.id);
      setLikesInFlight(new Set(pending));
    }
  }

  async function submit(
    action: PostAction,
    body: string,
    idempotencyKey?: string,
  ) {
    if (!token || !user) throw new Error('Authentication required');
    if (action.kind === 'delete') {
      await api.deletePost(action.id, token);
      remove(action.id);
      setNotice({ text: '投稿を削除しました。' });
      return;
    }
    const created = await recovery.send(user.id, token, {
      action,
      body,
      idempotencyKey,
    });
    if (created && !nearbySelected) prepend(created);
    setNotice({ text: created ? '投稿しました。' : '報告を送りました。' });
  }

  function renderPost(post: Post) {
    return (
      <PostCard
        key={post.id}
        onAction={open}
        onLike={() => void toggleLike(post)}
        onOpenSpot={onOpenSpot}
        own={user?.id === post.author.id}
        post={post}
        timeline={timeline}
        working={likesInFlight.has(post.id)}
      />
    );
  }

  const compose = (
    <Button
      disabled={status === 'loading'}
      icon={<Pencil color={colors.onPrimary} size={17} />}
      label="投稿する"
      onPress={() => open({ kind: 'compose', spotId, spotName })}
    />
  );
  const empty = locationRequired ? (
    <State
      actionLabel="現在地を使う"
      loading={location.status === 'requesting'}
      message={
        location.status === 'denied'
          ? '端末の設定で位置情報を許可してください。'
          : location.status === 'unavailable'
            ? '端末で位置情報を取得できる状態か確認してください。'
            : '位置情報を許可すると、近くの投稿やスポットを表示します。'
      }
      onAction={
        location.status === 'requesting'
          ? undefined
          : () => void location.requestLocation()
      }
      title={
        location.status === 'requesting'
          ? '現在地を確認しています'
          : '近くを探す'
      }
    />
  ) : page.problem ? null : page.phase === 'initial' ||
    page.phase === 'refresh' ? (
    <State loading title="投稿を読み込んでいます" />
  ) : (
    <State
      title={nearby ? '近くの投稿はまだありません' : 'まだ投稿がありません'}
    />
  );
  const banner = notice ? (
    <ThemedText
      accessibilityLiveRegion="polite"
      style={timeline && { padding: spacing.lg }}
      tone={notice.error ? 'danger' : 'default'}
    >
      {notice.text}
    </ThemedText>
  ) : null;
  const failed = page.problem ? (
    <State message={refreshInstruction()} title={page.problem.message} />
  ) : null;
  const more =
    page.phase === 'more' ? (
      <State loading title="続きを読み込んでいます" />
    ) : null;
  const action = draft?.action ?? dialog;
  const editor = action ? (
    <PostDialog
      action={action}
      draft={draft}
      onClose={() => {
        if (draft) recovery.discard();
        setDialog(null);
      }}
      onSubmit={(body, idempotencyKey) => submit(action, body, idempotencyKey)}
    />
  ) : null;

  if (!timeline) {
    return (
      <View style={{ gap: spacing.md }}>
        <Row style={styles.spotHeader}>
          <ThemedText accessibilityRole="header" variant="heading">
            この場所の投稿
          </ThemedText>
          {compose}
        </Row>
        {banner}
        {page.posts.length ? page.posts.map(renderPost) : empty}
        {failed}
        {more}
        {page.nextCursor && !page.problem && page.phase === 'idle' ? (
          <Button label="もっと読む" onPress={loadMore} variant="secondary" />
        ) : null}
        {editor}
      </View>
    );
  }

  const scope = (
    <Row style={styles.toolbar}>
      <Chip
        label="すべて"
        onPress={() => {
          if (!nearbySelected) return;
          setNearbySelected(false);
          location.stopLocation();
        }}
        selected={!nearbySelected}
      />
      <GuideAnchor target="nearby">
        <Chip
          label="近く"
          onPress={() => setNearbySelected(true)}
          selected={nearbySelected}
        />
      </GuideAnchor>
    </Row>
  );
  return (
    <Screen
      scroll={false}
      edges={embedded ? [] : ['top', 'left', 'right']}
      contentStyle={styles.content}
    >
      <View
        style={{
          gap: spacing.sm,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
        }}
      >
        {header ??
          (embedded ? null : (
            <ThemedText accessibilityRole="header" variant="title">
              投稿
            </ThemedText>
          ))}
        {scope}
      </View>
      <FlatList
        {...refreshProps}
        contentContainerStyle={{ paddingBottom: 64 + spacing.xl }}
        contentInsetAdjustmentBehavior="always"
        data={page.posts}
        keyExtractor={(post) => String(post.id)}
        ListEmptyComponent={empty ?? undefined}
        ListFooterComponent={
          (page.problem?.phase === 'more' ? failed : more) ?? undefined
        }
        ListHeaderComponent={
          <>
            {nearby && onOpenSpot ? (
              <NearbySpots
                active={active && focused}
                filters={nearby}
                onOpenSpot={onOpenSpot}
                revision={spotsRevision}
                token={token}
              />
            ) : null}
            {banner}
            {page.problem?.phase !== 'more' ? failed : null}
          </>
        }
        maintainVisibleContentPosition={keepPosition}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        renderItem={({ item }: ListRenderItemInfo<Post>) => renderPost(item)}
        style={[styles.content, refreshProps.style]}
      />
      <GuideAnchor
        style={[
          styles.fab,
          {
            bottom: spacing.lg + (Platform.OS === 'ios' ? bottom : 0),
            right: spacing.lg,
          },
        ]}
        target="compose"
      >
        <GlassSurface
          interactive
          style={{ borderRadius: radius.pill, padding: spacing.xs }}
        >
          <IconButton
            disabled={status === 'loading'}
            icon={<Pencil color={colors.onPrimary} size={23} />}
            label="投稿する"
            onPress={() => open({ kind: 'compose' })}
            style={[styles.fabButton, { backgroundColor: colors.primary }]}
            variant="filled"
          />
        </GlassSurface>
      </GuideAnchor>
      {editor}
    </Screen>
  );
}

export function FeedScreen(props: FeedProps) {
  const { user } = useSession();
  return <Posts key={user?.id ?? 'guest'} {...props} />;
}

export function SpotPosts(props: {
  spotId: number;
  spotName: string;
  onRequireAccount: () => void;
  refreshRevision?: number;
}) {
  const { user } = useSession();
  return <Posts key={`${props.spotId}:${user?.id ?? 'guest'}`} {...props} />;
}
