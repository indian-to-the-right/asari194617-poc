import {
  Bookmark,
  ChevronLeft,
  ExternalLink,
  Map,
  MapPin,
  SquareParking,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Image, Linking, ScrollView, StyleSheet, View } from 'react-native';

import { api, messageForError, spotCategoryNames, type Spot } from '@/api';
import { spotPhoto } from '@/assets/spotPhotos';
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

import { SpotPosts } from '../feed';

type DetailProps = {
  id: number;
  onBack: () => void;
  onOpenMap: (id: number) => void;
  onRequireAccount: () => void;
};

type SpotRequest = { id: number; token: string | null; attempt: number };
type SpotResult = { request: SpotRequest } & (
  { status: 'ready'; spot: Spot } | { status: 'error'; message: string }
);

const styles = StyleSheet.create({
  frame: { padding: 0, gap: 0 },
  toolbar: {
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  image: { width: '100%', aspectRatio: 16 / 9 },
  inlineText: { flexShrink: 1 },
  wrap: { flexWrap: 'wrap' },
  action: { flexGrow: 1, flexBasis: 144 },
});

function DetailFrame({
  action,
  children,
  onBack,
}: {
  action?: ReactNode;
  children: ReactNode;
  onBack: () => void;
}) {
  const { colors, spacing } = useTheme();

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
}: Omit<DetailProps, 'id'> & { spot: Spot; token: string | null }) {
  const { colors, radius, spacing } = useTheme();
  const [saved, setSaved] = useState(spot.saved);
  const [saving, setSaving] = useState(false);
  const favoriteInFlight = useRef(false);
  const [favoriteError, setFavoriteError] = useState<string>();
  const [directionsError, setDirectionsError] = useState(false);

  function changeFavorite() {
    if (favoriteInFlight.current) return;
    if (!token) {
      onRequireAccount();
      return;
    }

    const nextSaved = !saved;
    favoriteInFlight.current = true;
    setFavoriteError(undefined);
    setSaving(true);
    void api
      .setFavorite(spot.id, nextSaved, token)
      .then(() => setSaved(nextSaved))
      .catch((error: unknown) => {
        setFavoriteError(
          messageForError(
            error,
            '保存状態を変更できませんでした。もう一度お試しください。',
          ),
        );
      })
      .finally(() => {
        favoriteInFlight.current = false;
        setSaving(false);
      });
  }

  function openDirections() {
    const destination = encodeURIComponent(
      `${spot.latitude},${spot.longitude}`,
    );
    setDirectionsError(false);
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${destination}`,
    ).catch(() => setDirectionsError(true));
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
    >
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
      <View style={{ gap: spacing.xs }}>
        <Image
          accessible={false}
          resizeMode="cover"
          source={spotPhoto(spot.illustration)}
          style={[
            styles.image,
            { backgroundColor: colors.surfaceSubtle, borderRadius: radius.lg },
          ]}
        />
        <ThemedText tone="muted" variant="caption">
          写真はイメージです。
        </ThemedText>
      </View>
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
          label="地図で見る"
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
        spotId={spot.id}
        spotName={spot.name}
      />
    </DetailFrame>
  );
}

export function SpotDetailScreen({ id, ...props }: DetailProps) {
  const { status, token } = useSession();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SpotResult>();
  const request = useMemo(() => ({ id, token, attempt }), [id, token, attempt]);

  useEffect(() => {
    if (status !== 'ready') return;

    const controller = new AbortController();
    void api
      .getSpot(request.id, request.token, controller.signal)
      .then((spot) => {
        if (!controller.signal.aborted)
          setResult({ request, spot, status: 'ready' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            request,
            message: messageForError(error, 'もう一度お試しください。'),
            status: 'error',
          });
        }
      });

    return () => controller.abort();
  }, [request, status]);

  if (status !== 'ready' || result?.request !== request) {
    return (
      <DetailFrame onBack={props.onBack}>
        <State loading title="スポットを読み込んでいます" />
      </DetailFrame>
    );
  }

  if (result.status === 'error') {
    return (
      <DetailFrame onBack={props.onBack}>
        <State
          actionLabel="読み込み直す"
          message={result.message}
          onAction={() => setAttempt((previous) => previous + 1)}
          title="スポットを読み込めませんでした"
        />
      </DetailFrame>
    );
  }

  return <SpotDetailContent {...props} spot={result.spot} token={token} />;
}
