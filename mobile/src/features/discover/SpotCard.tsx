import {
  Bookmark,
  MapPin,
  MessageCircle,
  SquareParking,
} from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { spotCategoryNames, type Spot } from '@/api';
import { spotPhoto } from '@/assets/spotPhotos';
import { Card, IconButton, Row, ThemedText, useTheme } from '@/ui';

type SpotCardProps = {
  spot: Spot;
  onOpen: () => void;
  onToggleSaved?: () => void;
  saveBusy?: boolean;
  saveError?: string;
  featured?: boolean;
};

export function SpotCard({
  spot,
  onOpen,
  onToggleSaved,
  saveBusy,
  saveError,
  featured = false,
}: SpotCardProps) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const image = (
    <View
      style={
        featured
          ? styles.featuredImage
          : [styles.thumbnail, { borderRadius: radius.sm }]
      }
    >
      <Image
        accessible={false}
        resizeMode="cover"
        source={spotPhoto(spot.illustration)}
        style={[styles.image, { backgroundColor: colors.surfaceSubtle }]}
      />
      {featured ? (
        <ThemedText
          variant="caption"
          style={[
            styles.imageLabel,
            {
              backgroundColor: colors.surface,
              borderRadius: radius.sm,
              bottom: spacing.sm,
              paddingHorizontal: spacing.sm,
              right: spacing.sm,
            },
          ]}
        >
          画像はイメージです
        </ThemedText>
      ) : null}
    </View>
  );

  return (
    <Card style={{ gap: 0, padding: 0, overflow: 'hidden' }}>
      <Row
        style={[featured ? styles.featuredRow : styles.compactRow, { gap: 0 }]}
      >
        <Pressable
          accessibilityHint="場所の詳しい情報を表示します"
          accessibilityLabel={`${spot.name}、${spot.region}、${spotCategoryNames[spot.category]}`}
          accessibilityRole="button"
          onBlur={() => setFocused(false)}
          onFocus={() => setFocused(true)}
          onPress={onOpen}
          style={({ pressed }) => [
            featured ? styles.featuredContent : styles.compactContent,
            (focused || pressed) && { backgroundColor: colors.primarySubtle },
          ]}
        >
          {featured ? image : null}
          <Row
            style={{
              alignItems: 'center',
              flex: 1,
              gap: spacing.md,
              padding: spacing.md,
            }}
          >
            {featured ? null : image}
            <View style={{ flex: 1, gap: spacing.xs }}>
              {featured ? (
                <ThemedText variant="caption" tone="primary">
                  {spotCategoryNames[spot.category]}
                </ThemedText>
              ) : null}
              <ThemedText variant={featured ? 'heading' : 'subheading'}>
                {spot.name}
              </ThemedText>
              <Row style={{ gap: spacing.xs, alignItems: 'flex-start' }}>
                <MapPin
                  aria-hidden
                  color={colors.mutedText}
                  size={14}
                  style={styles.metadataIcon}
                />
                <ThemedText
                  variant="small"
                  tone="muted"
                  style={styles.metadata}
                >
                  {spot.region}
                </ThemedText>
                {featured ? null : (
                  <ThemedText variant="caption" tone="primary">
                    {spotCategoryNames[spot.category]}
                  </ThemedText>
                )}
              </Row>
              {featured ? (
                <ThemedText variant="small" numberOfLines={2}>
                  {spot.description}
                </ThemedText>
              ) : null}
              {featured && spot.parking ? (
                <Row style={{ gap: spacing.xs, alignItems: 'flex-start' }}>
                  <SquareParking
                    aria-hidden
                    color={colors.mutedText}
                    size={14}
                    style={styles.metadataIcon}
                  />
                  <ThemedText
                    variant="caption"
                    tone="muted"
                    style={styles.metadata}
                  >
                    {spot.parking}
                  </ThemedText>
                </Row>
              ) : null}
              <Row style={{ gap: spacing.xs }}>
                <MessageCircle aria-hidden color={colors.mutedText} size={14} />
                <ThemedText variant="caption" tone="muted">
                  {spot.post_count > 0
                    ? `投稿が${spot.post_count}件あります`
                    : '投稿はまだありません'}
                </ThemedText>
              </Row>
            </View>
          </Row>
        </Pressable>
        {onToggleSaved ? (
          <View
            style={[
              featured ? styles.featuredSave : styles.compactSave,
              { marginRight: spacing.sm },
              featured && {
                top: spacing.sm,
                backgroundColor: colors.surface,
                borderRadius: radius.pill,
              },
            ]}
          >
            <IconButton
              label={
                spot.saved
                  ? `${spot.name}の保存を取り消す`
                  : `${spot.name}を保存する`
              }
              disabled={saveBusy}
              icon={
                <Bookmark
                  aria-hidden
                  color={spot.saved ? colors.primary : colors.text}
                  fill={spot.saved ? colors.primary : 'none'}
                  size={20}
                />
              }
              onPress={onToggleSaved}
              variant={featured ? 'ghost' : 'plain'}
            />
          </View>
        ) : null}
      </Row>
      {saveError ? (
        <ThemedText
          accessibilityRole="alert"
          variant="small"
          tone="danger"
          style={{ paddingHorizontal: spacing.md, paddingBottom: spacing.md }}
        >
          {saveError}
        </ThemedText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  featuredContent: { width: '100%' },
  featuredRow: { alignItems: 'stretch', flexDirection: 'column' },
  featuredImage: { aspectRatio: 2.05, overflow: 'hidden' },
  featuredSave: { position: 'absolute', right: 0 },
  compactContent: { flex: 1 },
  compactRow: { alignItems: 'stretch' },
  compactSave: { justifyContent: 'center' },
  thumbnail: { width: 68, height: 68, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  imageLabel: { position: 'absolute' },
  metadata: { flexShrink: 1 },
  metadataIcon: { marginTop: 3 },
});
