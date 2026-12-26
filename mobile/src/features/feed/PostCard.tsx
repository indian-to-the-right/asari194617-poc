import { Flag, Heart, MapPin, Trash2 } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import type { Post } from '@/api';
import { Card, Chip, IconButton, Row, ThemedText, useTheme } from '@/ui';

import type { PostAction } from './PostDialog';

const dateTime = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'short',
});

const styles = StyleSheet.create({
  actions: { justifyContent: 'space-between' },
  identity: { flex: 1 },
  badge: {
    minWidth: 38,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineCard: {
    borderRadius: 0,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

export function PostCard({
  post,
  timeline,
  own,
  working,
  onOpenSpot,
  onLike,
  onAction,
}: {
  post: Post;
  timeline: boolean;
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
    <Card
      style={[
        { gap: spacing.sm, paddingBottom: spacing.xs },
        timeline && styles.timelineCard,
      ]}
    >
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
        <View style={styles.identity}>
          <ThemedText variant="subheading">
            {post.author.display_name}
          </ThemedText>
          {Number.isNaN(date.getTime()) ? null : (
            <ThemedText tone="muted" variant="caption">
              {dateTime.format(date)}
            </ThemedText>
          )}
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
      <Row style={styles.actions}>
        <IconButton
          disabled={working}
          icon={
            <Row>
              <Heart
                color={heartColor}
                fill={post.liked ? heartColor : 'none'}
                size={18}
              />
              <ThemedText tone="muted" variant="caption">
                {post.like_count}
              </ThemedText>
            </Row>
          }
          label={
            post.liked
              ? `いいねを取り消す（${post.like_count}）`
              : `いいねする（${post.like_count}）`
          }
          onPress={onLike}
          variant="plain"
        />
        <IconButton
          disabled={working}
          icon={
            own ? (
              <Trash2 color={colors.mutedText} size={17} />
            ) : (
              <Flag color={colors.mutedText} size={17} />
            )
          }
          label={own ? 'この投稿を削除する' : 'この投稿を報告する'}
          onPress={() =>
            onAction(
              own
                ? { kind: 'delete', id: post.id }
                : {
                    kind: 'report',
                    id: post.id,
                    author: post.author.display_name,
                  },
            )
          }
          variant="plain"
        />
      </Row>
    </Card>
  );
}
