import {
  Flag,
  Heart,
  MapPin,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react-native';
import { useRef, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { api, messageForError, type Post } from '@/api';
import { useSession } from '@/session';
import {
  Button,
  Card,
  Chip,
  IconButton,
  Row,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useTheme,
} from '@/ui';

import { PostDialog, type PostAction } from './PostDialog';
import { usePosts } from './usePosts';

const dateTime = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'short',
});
const styles = StyleSheet.create({
  postActions: { justifyContent: 'space-between', flexWrap: 'wrap' },
  postIdentity: { flex: 1 },
  postMeta: { flexWrap: 'wrap' },
  badge: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

type FeedProps = {
  onOpenSpot?: (id: number) => void;
  onRequireAccount: () => void;
};
type PostsProps = FeedProps & { spotId?: number; spotName?: string };

function PostCard({
  post,
  own,
  working,
  onOpenSpot,
  onLike,
  onAction,
}: {
  post: Post;
  own: boolean;
  working: boolean;
  onOpenSpot?: (id: number) => void;
  onLike: () => void;
  onAction: (action: PostAction) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const spot = post.spot;
  const initial = Array.from(post.author.display_name)[0];
  const heartColor = post.liked ? colors.danger : colors.mutedText;
  const date = new Date(post.created_at);

  return (
    <Card style={{ gap: spacing.md }}>
      <Row>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.badge,
            {
              backgroundColor: colors.primarySubtle,
              borderRadius: radius.pill,
            },
          ]}
        >
          <ThemedText tone="primary" variant="subheading">
            {initial}
          </ThemedText>
        </View>
        <View style={styles.postIdentity}>
          <ThemedText variant="subheading">
            {post.author.display_name}
          </ThemedText>
          <Row style={styles.postMeta}>
            <ThemedText tone="muted" variant="caption">
              @{post.author.username}
            </ThemedText>
            {Number.isNaN(date.getTime()) ? null : (
              <ThemedText tone="muted" variant="caption">
                {dateTime.format(date)}
              </ThemedText>
            )}
          </Row>
        </View>
      </Row>
      <ThemedText selectable>{post.body}</ThemedText>
      {spot && onOpenSpot ? (
        <Chip
          label={spot.name + 'を開く'}
          onPress={() => onOpenSpot(spot.id)}
          icon={<MapPin color={colors.primary} size={15} />}
        />
      ) : null}
      <Row style={styles.postActions}>
        <Button
          disabled={working}
          icon={
            <Heart
              color={heartColor}
              fill={post.liked ? heartColor : 'none'}
              size={18}
            />
          }
          label={
            post.liked
              ? `いいねを取り消す（${post.like_count}）`
              : `いいねする（${post.like_count}）`
          }
          onPress={onLike}
          variant="ghost"
        />
        <IconButton
          disabled={working}
          icon={
            own ? (
              <Trash2 color={colors.mutedText} size={19} />
            ) : (
              <Flag color={colors.mutedText} size={19} />
            )
          }
          label={own ? 'この投稿を削除する' : 'この投稿を報告する'}
          onPress={() =>
            onAction({ kind: own ? 'delete' : 'report', id: post.id })
          }
          variant="plain"
        />
      </Row>
    </Card>
  );
}

function Posts({ spotId, spotName, onOpenSpot, onRequireAccount }: PostsProps) {
  const { colors, spacing } = useTheme();
  const { status, user, token } = useSession();
  const { page, refresh, loadMore, prepend, remove, setLiked } = usePosts(
    spotId,
    token,
  );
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
    if (!token) throw new Error('Authentication required');
    if (action.kind === 'compose') {
      const created = await api.createPost(
        { body, spot_id: spotId },
        token,
        idempotencyKey,
      );
      prepend(created);
      setNotice({ text: '投稿しました。' });
    } else if (action.kind === 'delete') {
      await api.deletePost(action.id, token);
      remove(action.id);
      setNotice({ text: '投稿を削除しました。' });
    } else {
      await api.reportPost(action.id, body, token);
      setNotice({ text: '報告を送りました。' });
    }
  }

  const compose = (
    <Button
      disabled={status === 'loading'}
      icon={<Pencil color={colors.onPrimary} size={17} />}
      label="投稿する"
      onPress={() => open({ kind: 'compose' })}
    />
  );
  const hasPosts = page.posts.length > 0;
  const loading = page.phase === 'initial' || page.phase === 'refresh';
  const contents = (
    <>
      {spotId === undefined ? (
        <ScreenHeader
          title="投稿を読む"
          action={
            <Row>
              <IconButton
                disabled={loading}
                icon={<RefreshCw color={colors.primary} size={18} />}
                label="投稿を読み直す"
                onPress={refresh}
              />
              {compose}
            </Row>
          }
        />
      ) : (
        <Row style={styles.postActions}>
          <ThemedText accessibilityRole="header" variant="heading">
            この場所の投稿を読む
          </ThemedText>
          {compose}
        </Row>
      )}
      {notice ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          tone={notice.error ? 'danger' : 'default'}
        >
          {notice.text}
        </ThemedText>
      ) : null}
      {!hasPosts && loading ? (
        <State loading title="投稿を読み込んでいます" />
      ) : !hasPosts && !page.problem ? (
        <State title="まだ投稿がありません" />
      ) : null}
      {page.posts.map((post) => (
        <PostCard
          key={post.id}
          onAction={open}
          onLike={() => void toggleLike(post)}
          onOpenSpot={onOpenSpot}
          own={user?.id === post.author.id}
          post={post}
          working={likesInFlight.has(post.id)}
        />
      ))}
      {page.problem ? (
        <State
          title={page.problem.message}
          actionLabel="読み直す"
          onAction={page.problem.offset > 0 ? loadMore : refresh}
        />
      ) : page.nextOffset !== null ? (
        <Button
          disabled={loading}
          label="もっと読む"
          loading={page.phase === 'more'}
          onPress={loadMore}
          variant="secondary"
        />
      ) : null}
      {dialog ? (
        <PostDialog
          action={dialog}
          onClose={() => setDialog(null)}
          onSubmit={(body, idempotencyKey) =>
            submit(dialog, body, idempotencyKey)
          }
          spotName={spotName}
        />
      ) : null}
    </>
  );

  if (spotId !== undefined) {
    return <View style={{ gap: spacing.md }}>{contents}</View>;
  }

  return (
    <Screen
      edges={['top', 'left', 'right']}
      contentStyle={{ gap: spacing.md }}
      refreshControl={
        <RefreshControl
          colors={[colors.primary]}
          onRefresh={refresh}
          refreshing={page.phase === 'refresh'}
          tintColor={colors.primary}
        />
      }
    >
      {contents}
    </Screen>
  );
}

export function FeedScreen(props: Required<FeedProps>) {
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
