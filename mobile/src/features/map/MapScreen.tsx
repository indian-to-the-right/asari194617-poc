import { ArrowLeft, MapPin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { api, messageForError, spotCategoryNames, type Spot } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  Card,
  IconButton,
  Row,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useTheme,
} from '../../ui';
import { MapPreview } from './MapPreview';
import { loadMapSpots, selectMapSpot } from './mapSpots';

type Props = {
  spotId?: number | null;
  onBack?: () => void;
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
};

type SpotResult =
  { revision: number; spots: Spot[] } | { revision: number; error: string };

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
  const { height } = useWindowDimensions();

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

  const reload = () => setRevision((previous) => previous + 1);
  const refreshing = result?.revision !== revision;
  const spots = result && 'spots' in result ? result.spots : [];
  const { focusedSpot, selectedSpot } = selectMapSpot(spots, selectedId);

  return (
    <Screen
      scroll={false}
      edges={
        onBack ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']
      }
      contentStyle={{ gap: spacing.md }}
    >
      {onBack ? (
        <Row>
          <IconButton
            label="戻る"
            onPress={onBack}
            icon={<ArrowLeft color={colors.text} size={21} />}
          />
          <ScreenHeader title="地図で探す" />
        </Row>
      ) : (
        <ScreenHeader title="地図で探す" />
      )}

      {spots.length ? (
        <>
          {selectedSpot ? (
            <MapPreview
              height={Math.min(350, Math.max(145, Math.round(height * 0.34)))}
              selectedSpot={selectedSpot}
              focusedSpot={focusedSpot}
              spots={spots}
              onSelect={setSelectedId}
              token={token}
              onRequireAccount={onRequireAccount}
            />
          ) : null}

          <FlatList
            accessibilityLabel="地図に載っているスポット"
            contentInsetAdjustmentBehavior={
              Platform.OS === 'ios' ? 'always' : undefined
            }
            data={spots}
            keyExtractor={(spot) => String(spot.id)}
            refreshing={refreshing}
            onRefresh={reload}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              gap: spacing.sm,
              paddingBottom: spacing.xl,
            }}
            ListHeaderComponent={
              <View style={{ gap: spacing.md, paddingBottom: spacing.xs }}>
                {selectedSpot ? (
                  <Card style={{ gap: spacing.md, padding: spacing.md }}>
                    <View>
                      <ThemedText variant="heading">
                        {selectedSpot.name}
                      </ThemedText>
                      <ThemedText tone="muted" variant="small">
                        {selectedSpot.region} /{' '}
                        {spotCategoryNames[selectedSpot.category]}
                      </ThemedText>
                    </View>
                    <Button
                      label="詳細を見る"
                      onPress={() => onOpenSpot(selectedSpot.id)}
                      variant="secondary"
                    />
                  </Card>
                ) : (
                  <ThemedText
                    accessibilityRole="alert"
                    accessibilityLiveRegion="polite"
                  >
                    指定されたスポットが見つかりませんでした。下の一覧から選び直してください。
                  </ThemedText>
                )}
                <ThemedText accessibilityRole="header" variant="subheading">
                  スポットを選ぶ
                </ThemedText>
              </View>
            }
            renderItem={({ item }) => {
              const selected = item.id === selectedSpot?.id;
              const focused = item.id === focusedRowId;
              return (
                <Pressable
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
            }}
          />
        </>
      ) : refreshing ? (
        <State title="スポットを読み込んでいます" loading />
      ) : result && 'error' in result ? (
        <State
          title={result.error}
          actionLabel="再読み込みする"
          onAction={reload}
        />
      ) : selectedId !== undefined ? (
        <State title="指定されたスポットが見つかりませんでした" />
      ) : (
        <State title="地図に表示するスポットがありません" />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  resultRow: {
    borderWidth: 1,
    minHeight: 48,
    justifyContent: 'center',
  },
  resultText: { flex: 1 },
});
