import {
  Bookmark,
  ChevronLeft,
  ExternalLink,
  Map,
  MapPin,
  SquareParking,
} from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { api, messageForError, spotCategoryNames, type Spot } from '@/api';
import { PlacePhoto } from '@/features/photos/PlacePhoto';
import { useSession } from '@/session';
import {
  Button,
  Card,
  Chip,
  IconButton,
  refreshInstruction,
  Row,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useScrollRefresh,
  useTheme,
} from '@/ui';

import { favoriteFor, useFavorites, useFavoriteStore } from '../favorites';
import { SpotPosts } from '../feed';
import { createDirections } from './directions';

type DetailProps = {
  id: number;
  onBack: () => void;
  onOpenMap: (id: number) => void;
  onRequireAccount: () => void;
};

type SpotRequest = { id: number; token: string | null; attempt: number };
type SpotResult = { request: SpotRequest } & (
  | { status: 'ready'; spot: Spot }
  | { status: 'error'; message: string; spot?: Spot }
);

const styles = StyleSheet.create({
  frame: { padding: 0, gap: 0 },
  toolbar: {
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inlineText: { flexShrink: 1 },
  wrap: { flexWrap: 'wrap' },
  action: { flexGrow: 1, flexBasis: 144 },
});

function DetailFrame({
  action,
  children,
  onBack,
  onRefresh,
  refreshing,
}: {
  action?: ReactNode;
  children: ReactNode;
  onBack: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const { colors, spacing } = useTheme();
  const scrollRefresh = useScrollRefresh(onRefresh, refreshing);

  return (
    <Screen contentStyle={styles.frame} scroll={false}>
      <Row
        style={[
          styles.toolbar,
          {
            borderBottomColor: colors.border,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.xs,
          },
        ]}
      >
        <Button
          icon={<ChevronLeft color={colors.primary} size={18} />}
          label="戻る"
          onPress={onBack}
          variant="ghost"
        />
        {action}
      </Row>
      <ScrollView
        {...scrollRefresh}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Screen>
  );
}

function SpotDetailContent({
  spot,
  token,
  onBack,
  onOpenMap,
  onRequireAccount,
  onRefresh,
  refreshing,
  refreshRevision,
  refreshIssue,
}: Omit<DetailProps, 'id'> & {
  spot: Spot;
  token: string | null;
  onRefresh: () => void;
  refreshing: boolean;
  refreshRevision: number;
  refreshIssue?: string;
}) {
  const { colors, spacing } = useTheme();
  const { changes, toggle } = useFavorites();
  const {
    saved,
    pending: saving,
    error: favoriteError,
  } = favoriteFor(changes, spot);
  const [directionsError, setDirectionsError] = useState(false);

  function changeFavorite() {
    if (token) void toggle(spot);
    else onRequireAccount();
  }

  const [directions] = useState(() => createDirections(api.recordDirection));
  useEffect(() => {
    directions.view();
  }, [directions]);

  function openDirections() {
    const destination = encodeURIComponent(
      `${spot.latitude},${spot.longitude}`,
    );
    setDirectionsError(false);
    void directions
      .open(() =>
        Linking.openURL(
          `https://www.google.com/maps/dir/?api=1&destination=${destination}`,
        ),
      )
      .catch(() => setDirectionsError(true));
  }

  return (
    <DetailFrame
      action={
        <IconButton
          disabled={saving}
          icon={
            <Bookmark
              color={colors.primary}
              fill={saved ? colors.primary : 'none'}
              size={20}
            />
          }
          label={saved ? '保存を解除する' : 'スポットを保存する'}
          onPress={changeFavorite}
          variant={saved ? 'filled' : 'ghost'}
        />
      }
      onBack={onBack}
      onRefresh={onRefresh}
      refreshing={refreshing}
    >
      {refreshIssue ? (
        <State title="スポットを更新できませんでした" message={refreshIssue} />
      ) : null}
      {favoriteError ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          tone="danger"
          variant="small"
        >
          {favoriteError}
        </ThemedText>
      ) : null}
      <View style={{ gap: spacing.sm }}>
        <ScreenHeader title={spot.name} />
        <Row style={styles.wrap}>
          <MapPin color={colors.mutedText} size={16} />
          <ThemedText style={styles.inlineText} tone="muted" variant="small">
            {spot.region}
          </ThemedText>
          <Chip label={spotCategoryNames[spot.category]} />
        </Row>
        <ThemedText>{spot.description}</ThemedText>
      </View>
      <Row style={styles.wrap}>
        <Button
          icon={<Map color={colors.onPrimary} size={18} />}
          label="地図"
          onPress={() => onOpenMap(spot.id)}
          style={styles.action}
        />
        <Button
          icon={<ExternalLink color={colors.text} size={18} />}
          label="経路を開く"
          onPress={openDirections}
          style={styles.action}
          variant="secondary"
        />
      </Row>
      {directionsError ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          tone="danger"
          variant="small"
        >
          Google マップを開けませんでした。もう一度お試しください。
        </ThemedText>
      ) : null}
      <PlacePhoto spot={spot} variant="detail" />
      <Card>
        <Row>
          <SquareParking color={colors.primary} size={20} />
          <ThemedText
            accessibilityRole="header"
            style={styles.inlineText}
            variant="subheading"
          >
            バイクはどこに停められる？
          </ThemedText>
        </Row>
        <ThemedText tone={spot.parking ? 'default' : 'muted'}>
          {spot.parking ?? '駐車できる場所は現地で確認してください。'}
        </ThemedText>
      </Card>
      <SpotPosts
        onRequireAccount={onRequireAccount}
        refreshRevision={refreshRevision}
        spotId={spot.id}
        spotName={spot.name}
      />
    </DetailFrame>
  );
}

export function SpotDetailScreen({ id, ...props }: DetailProps) {
  const { status, token } = useSession();
  const { beginRead } = useFavoriteStore();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SpotResult>();
  const request = useMemo(() => ({ id, token, attempt }), [id, token, attempt]);
  const visible =
    result?.request.id === id && result.request.token === token
      ? result
      : undefined;
  const refreshing = Boolean(visible && visible.request !== request);

  function refresh() {
    setAttempt((previous) => previous + 1);
  }

  useEffect(() => {
    if (status !== 'ready') return;

    const controller = new AbortController();
    const reconcile = beginRead();
    void api
      .getSpot(request.id, request.token, controller.signal)
      .then((spot) => {
        if (controller.signal.aborted) return;
        reconcile([spot]);
        setResult({ request, spot, status: 'ready' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult((previous) => ({
            request,
            message: messageForError(error, 'もう一度お試しください。'),
            spot:
              previous?.request.id === request.id &&
              previous.request.token === request.token
                ? previous.spot
                : undefined,
            status: 'error',
          }));
        }
      });

    return () => controller.abort();
  }, [request, status, beginRead]);

  if (status !== 'ready' || !visible) {
    return (
      <DetailFrame onBack={props.onBack}>
        <State loading title="スポットを読み込んでいます" />
      </DetailFrame>
    );
  }

  const refreshIssue =
    visible.status === 'error'
      ? `${visible.message}\n${refreshInstruction()}`
      : undefined;

  if (!visible.spot) {
    return (
      <DetailFrame
        onBack={props.onBack}
        onRefresh={refresh}
        refreshing={refreshing}
      >
        <State message={refreshIssue} title="スポットを読み込めませんでした" />
      </DetailFrame>
    );
  }

  return (
    <SpotDetailContent
      {...props}
      onRefresh={refresh}
      refreshing={refreshing}
      refreshIssue={refreshIssue}
      refreshRevision={attempt}
      spot={visible.spot}
      token={token}
    />
  );
}
