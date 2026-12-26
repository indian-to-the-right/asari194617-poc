import { MapPin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { api, messageForError, spotCategoryNames, type Spot } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  refreshInstruction,
  Row,
  State,
  ThemedText,
  useTheme,
} from '../../ui';
import { MapWorkspace } from './MapWorkspace';
import { loadMapSpots, selectMapSpot } from './mapSpots';

type Props = {
  spotId?: number | null;
  onBack?: () => void;
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
};

type SpotResult =
  { revision: number; spots: Spot[] } | { revision: number; error: string };
const emptySpots: Spot[] = [];

export function MapScreen(props: Props) {
  return (
    <MapContent
      key={
        props.spotId === undefined ? 'overview' : (props.spotId ?? 'invalid')
      }
      {...props}
    />
  );
}

function MapContent({ spotId, onBack, onOpenSpot, onRequireAccount }: Props) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<SpotResult>();
  const [selectedId, setSelectedId] = useState(spotId);
  const [focusedRowId, setFocusedRowId] = useState<number>();
  const { token } = useSession();
  const { colors, radius, spacing } = useTheme();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadSpots() {
      try {
        const spots = await loadMapSpots(api, spotId, signal);
        if (!signal.aborted) {
          setResult({ revision, spots });
        }
      } catch (error) {
        if (!signal.aborted) {
          setResult({
            revision,
            error: messageForError(error, 'スポットを読み込めませんでした。'),
          });
        }
      }
    }

    void loadSpots();
    return () => controller.abort();
  }, [revision, spotId]);

  const refreshing = result?.revision !== revision;
  const spots = result && 'spots' in result ? result.spots : emptySpots;
  const { focusedSpot, selectedSpot } = selectMapSpot(spots, selectedId);
  const error = result && 'error' in result ? result.error : undefined;
  const missing = selectedId !== undefined && !selectedSpot;

  return (
    <MapWorkspace
      drawerTitle={selectedSpot?.name ?? 'スポット'}
      drawerSummary={
        selectedSpot
          ? `${selectedSpot.region} / ${spotCategoryNames[selectedSpot.category]}`
          : refreshing
            ? 'スポットを読み込んでいます'
            : (error ??
              (missing
                ? '指定されたスポットが見つかりませんでした'
                : undefined))
      }
      selectedSpot={selectedSpot}
      focusedSpot={focusedSpot}
      spots={spots}
      onSelect={setSelectedId}
      token={token}
      onRequireAccount={onRequireAccount}
      onBack={onBack}
      refreshing={refreshing}
      refreshKey={revision}
      onRefresh={() => setRevision((previous) => previous + 1)}
    >
      {selectedSpot ? (
        <Button
          label="詳細を見る"
          onPress={() => onOpenSpot(selectedSpot.id)}
          variant="secondary"
        />
      ) : null}
      {refreshing && !spots.length ? (
        <State title="スポットを読み込んでいます" loading />
      ) : error ? (
        <State title={error} message={refreshInstruction()} />
      ) : missing && spots.length ? (
        <ThemedText accessibilityRole="alert" accessibilityLiveRegion="polite">
          下の一覧からスポットを選び直してください。
        </ThemedText>
      ) : !spots.length ? (
        <State
          title={
            missing
              ? '指定されたスポットが見つかりませんでした'
              : '地図に表示するスポットがありません'
          }
        />
      ) : null}
      {spots.length ? (
        <ThemedText accessibilityRole="header" variant="subheading">
          スポットを選ぶ
        </ThemedText>
      ) : null}
      {spots.map((item) => {
        const selected = item.id === selectedSpot?.id;
        const focused = item.id === focusedRowId;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            aria-pressed={Platform.OS === 'web' ? selected : undefined}
            onFocus={() => setFocusedRowId(item.id)}
            onBlur={() => setFocusedRowId(undefined)}
            onPress={() => setSelectedId(item.id)}
            style={({ pressed }) => [
              styles.resultRow,
              {
                backgroundColor: selected
                  ? colors.primarySubtle
                  : colors.surface,
                borderColor: focused
                  ? colors.text
                  : selected
                    ? colors.primary
                    : colors.border,
                borderRadius: radius.md,
                opacity: pressed ? 0.72 : 1,
                padding: spacing.md,
              },
            ]}
          >
            <Row>
              <MapPin
                size={18}
                color={selected ? colors.primary : colors.mutedText}
              />
              <View style={styles.resultText}>
                <ThemedText variant="body">{item.name}</ThemedText>
                <ThemedText tone="muted" variant="small">
                  {item.region} / {spotCategoryNames[item.category]}
                </ThemedText>
              </View>
            </Row>
          </Pressable>
        );
      })}
    </MapWorkspace>
  );
}

const styles = StyleSheet.create({
  resultRow: { borderWidth: 1, minHeight: 48, justifyContent: 'center' },
  resultText: { flex: 1 },
});
