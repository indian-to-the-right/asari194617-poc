import {
  Bookmark,
  MapPin,
  MessageCircle,
  SquareParking,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { spotCategoryNames, type Spot } from '@/api';
import { PlacePhoto } from '@/features/photos/PlacePhoto';
import { Card, IconButton, Row, ThemedText, useTheme } from '@/ui';

type SpotCardProps = {
  spot: Spot;
  onOpen: () => void;
  onToggleSaved?: () => void;
  saveBusy?: boolean;
  saveError?: string;
  featured?: boolean;
  loadPhoto?: boolean;
};

export function SpotCard({
  spot,
  onOpen,
  onToggleSaved,
  saveBusy,
  saveError,
  featured = false,
  loadPhoto = false,
}: SpotCardProps) {
  const { colors, spacing } = useTheme();
  const [focused, setFocused] = useState(false);

  return (
    <Card style={{ gap: 0, padding: 0, overflow: 'hidden' }}>
      <Row style={styles.cardRow}>
        <Pressable
          accessibilityHint="場所の詳しい情報を表示します"
          accessibilityLabel={`${spot.name}、${spot.region}、${spotCategoryNames[spot.category]}`}
          accessibilityRole="button"
          onBlur={() => setFocused(false)}
          onFocus={() => setFocused(true)}
          onPress={onOpen}
          style={({ pressed }) => [
            styles.content,
            (focused || pressed) && { backgroundColor: colors.primarySubtle },
          ]}
        >
          <View style={{ flex: 1, gap: spacing.xs, padding: spacing.md }}>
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
              <ThemedText variant="small" tone="muted" style={styles.metadata}>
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
        </Pressable>
        {onToggleSaved ? (
          <View style={[styles.save, { marginRight: spacing.sm }]}>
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
      {loadPhoto && spot.has_photo ? (
        <PlacePhoto spot={spot} variant={featured ? 'featured' : 'compact'} />
      ) : null}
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
  content: { flex: 1 },
  cardRow: { alignItems: 'stretch', gap: 0 },
  save: { justifyContent: 'center' },
  metadata: { flexShrink: 1 },
  metadataIcon: { marginTop: 3 },
});
