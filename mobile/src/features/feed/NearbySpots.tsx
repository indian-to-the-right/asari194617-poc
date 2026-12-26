import { MapPin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api, type Spot } from '@/api';
import type { nearbyQuery } from '@/features/location';
import { Card, Chip, Row, ThemedText, useTheme } from '@/ui';

type NearbySpotsProps = {
  active: boolean;
  filters: NonNullable<ReturnType<typeof nearbyQuery>>;
  onOpenSpot: (id: number) => void;
  revision: number;
  token: string | null;
};

const styles = StyleSheet.create({ links: { flexWrap: 'wrap' } });

export function NearbySpots({
  active,
  filters: {
    near_latitude: latitude,
    near_longitude: longitude,
    radius_km: radius,
  },
  onOpenSpot,
  revision,
  token,
}: NearbySpotsProps) {
  const { colors, spacing } = useTheme();
  const cell = `${latitude}:${longitude}:${radius}`;
  const [result, setResult] = useState<{
    cell: string;
    spots: Spot[] | null;
  }>();
  const visible = result?.cell === cell ? result.spots : undefined;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void api
      .listSpots(
        {
          near_latitude: latitude,
          near_longitude: longitude,
          radius_km: radius,
          limit: 3,
        },
        token,
        controller.signal,
      )
      .then((spots) => {
        if (!controller.signal.aborted) setResult({ cell, spots });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ cell, spots: null });
      });
    return () => controller.abort();
  }, [active, cell, latitude, longitude, radius, revision, token]);

  return (
    <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }}>
      <Card style={{ padding: spacing.md }}>
        <ThemedText accessibilityRole="header" variant="subheading">
          近くのスポット
        </ThemedText>
        {visible?.length ? (
          <Row style={styles.links}>
            {visible.map((spot) => (
              <Chip
                icon={<MapPin aria-hidden color={colors.primary} size={15} />}
                key={spot.id}
                label={spot.name}
                onPress={() => onOpenSpot(spot.id)}
              />
            ))}
          </Row>
        ) : (
          <ThemedText
            accessibilityLiveRegion="polite"
            tone="muted"
            variant="small"
          >
            {visible === undefined
              ? '近くのスポットを読み込んでいます。'
              : visible === null
                ? '近くのスポットを読み込めませんでした。'
                : '近くに掲載済みのスポットはありません。'}
          </ThemedText>
        )}
      </Card>
    </View>
  );
}
