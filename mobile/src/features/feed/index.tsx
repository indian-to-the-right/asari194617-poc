import { useIsFocused } from 'expo-router';
import { Pencil } from 'lucide-react-native';
import { useRef, useState, type ReactNode } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';

import { api, messageForError, type Post } from '@/api';
import { useSession } from '@/session';
import { Button, Row, Screen, State, ThemedText, useTheme } from '@/ui';

import { useDraftRecovery } from './DraftProvider';
import { PostCard } from './PostCard';
import { PostDialog, type PostAction } from './PostDialog';
import { usePosts } from './usePosts';

const styles = StyleSheet.create({
  content: { flex: 1, padding: 0, gap: 0 },
  toolbar: { justifyContent: 'space-between' },
  toolbarHeading: { flex: 1 },
  spotHeader: { justifyContent: 'space-between', flexWrap: 'wrap' },
});
const keepPosition = { minIndexForVisible: 0, autoscrollToTopThreshold: 24 };
const refreshAction = [{ name: 'refresh', label: '新着を読み込む' }];

type FeedProps = {
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
  header?: ReactNode;
  embedded?: boolean;
};
type PostsProps = Omit<FeedProps, 'onOpenSpot'> & {
  onOpenSpot?: FeedProps['onOpenSpot'];
  spotId?: number;
  spotName?: string;
};

function Posts({
  spotId,
  spotName,
  onOpenSpot,
  onRequireAccount,
  header,
  embedded = false,
}: PostsProps) {
  const { colors, spacing } = useTheme();
  const { status, user, token } = useSession();
  const { page, refresh, loadMore, retry, prepend, remove, setLiked } =
    usePosts(spotId, token);
  const focused = useIsFocused();
  const recovery = useDraftRecovery();
  const draft = spotId === undefined && focused ? recovery.draft : null;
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
    if (created) prepend(created);
    setNotice({ text: created ? '投稿しました。' : '報告を送りました。' });
  }

  const timeline = spotId === undefined;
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
  const empty = page.problem ? null : page.phase === 'initial' ||
    page.phase === 'refresh' ? (
    <State loading title="投稿を読み込んでいます" />
  ) : (
    <State title="まだ投稿がありません" />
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
    <State
      title={page.problem.message}
      actionLabel="読み直す"
      onAction={retry}
    />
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
            この場所の投稿を読む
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

  return (
    <Screen
      scroll={false}
      edges={embedded ? [] : ['top', 'left', 'right']}
      contentStyle={styles.content}
    >
      <Row
        style={[
          styles.toolbar,
          { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
        ]}
      >
        <View style={styles.toolbarHeading}>
          {header ??
            (embedded ? null : (
              <ThemedText accessibilityRole="header" variant="title">
                投稿を読む
              </ThemedText>
            ))}
        </View>
        {compose}
      </Row>
      <FlatList
        accessibilityActions={refreshAction}
        contentContainerStyle={{ paddingBottom: spacing.lg }}
        contentInsetAdjustmentBehavior="always"
        data={page.posts}
        keyExtractor={(post) => String(post.id)}
        ListEmptyComponent={empty ?? undefined}
        ListFooterComponent={
          (page.problem?.phase === 'more' ? failed : more) ?? undefined
        }
        ListHeaderComponent={
          page.problem && page.problem.phase !== 'more' ? (
            <>
              {banner}
              {failed}
            </>
          ) : (
            (banner ?? undefined)
          )
        }
        maintainVisibleContentPosition={keepPosition}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'refresh') refresh();
        }}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            colors={[colors.primary]}
            onRefresh={refresh}
            refreshing={page.phase === 'refresh'}
            tintColor={colors.primary}
          />
        }
        renderItem={({ item }: ListRenderItemInfo<Post>) => renderPost(item)}
        style={styles.content}
      />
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
}) {
  const { user } = useSession();
  return <Posts key={`${props.spotId}:${user?.id ?? 'guest'}`} {...props} />;
}
