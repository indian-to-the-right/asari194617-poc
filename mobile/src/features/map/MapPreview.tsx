import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';

import { ApiError, api } from '../../api';
import { Card, refreshInstruction, State, useTheme } from '../../ui';
import type { MapPreviewProps } from './types';

export function canCenterMapOnLocation() {
  return false;
}

export function MapPreview({
  selectedSpot,
  token,
  onRequireAccount,
  fallback,
  mapPadding,
  refreshKey = 0,
}: MapPreviewProps) {
  const { colors, isDark, spacing } = useTheme();

  const surface =
    fallback ??
    (selectedSpot && token ? (
      <StaticMap
        key={`${selectedSpot.id}:${isDark}`}
        spotId={selectedSpot.id}
        spotName={selectedSpot.name}
        token={token}
        dark={isDark}
        revision={refreshKey}
      />
    ) : (
      <Card>
        {selectedSpot ? (
          <State
            title="地図を見るにはログインしてください"
            actionLabel="ログインする"
            onAction={onRequireAccount}
          />
        ) : (
          <State title="スポットを選ぶと地図を表示します" />
        )}
      </Card>
    ));

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: colors.surfaceSubtle,
          paddingTop: mapPadding.top,
          paddingBottom: mapPadding.bottom,
          paddingHorizontal: spacing.md,
        },
      ]}
    >
      <View style={styles.preview}>{surface}</View>
    </View>
  );
}

type StaticMapProps = {
  spotId: number;
  spotName: string;
  token: string;
  dark: boolean;
  revision: number;
};

type ImageResult =
  | { token: string; revision: number; url: string }
  | { token: string; revision: number; error: string; canRetry: boolean };

function StaticMap({
  spotId,
  spotName,
  token,
  dark,
  revision,
}: StaticMapProps) {
  const [result, setResult] = useState<ImageResult>();

  useEffect(() => {
    const controller = new AbortController();

    void api.getStaticMap(spotId, dark, token, controller.signal).then(
      ({ url }) => {
        if (!controller.signal.aborted) {
          setResult({ token, revision, url });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const unavailable = error instanceof ApiError && error.status === 503;
        setResult({
          token,
          revision,
          error: unavailable
            ? 'この環境では地図を表示できません'
            : '地図を読み込めませんでした',
          canRetry: !unavailable,
        });
      },
    );

    return () => controller.abort();
  }, [dark, revision, spotId, token]);

  if (!result || result.revision !== revision || result.token !== token) {
    return <State title="地図を読み込んでいます" loading />;
  }

  if ('error' in result) {
    return (
      <State
        title={result.error}
        message={
          result.canRetry
            ? `地図の情報を開いてください。${refreshInstruction()}`
            : undefined
        }
      />
    );
  }

  return (
    <GoogleMapImage
      key={result.url}
      url={result.url}
      spotName={spotName}
      onError={() => {
        setResult({
          token,
          revision,
          error: '地図を表示できませんでした',
          canRetry: true,
        });
      }}
    />
  );
}

type GoogleMapImageProps = {
  url: string;
  spotName: string;
  onError: () => void;
};

function GoogleMapImage({ url, spotName, onError }: GoogleMapImageProps) {
  const [loaded, setLoaded] = useState(false);
  const { colors, radius } = useTheme();

  return (
    <View
      style={[
        styles.imageFrame,
        {
          borderRadius: radius.lg,
          backgroundColor: colors.surfaceSubtle,
        },
      ]}
    >
      <Image
        accessible
        accessibilityLabel={`${spotName}のGoogle マップ`}
        source={{ uri: url }}
        resizeMode="contain"
        style={[StyleSheet.absoluteFill, styles.image]}
        onLoad={() => setLoaded(true)}
        onError={onError}
      />
      {!loaded && (
        <ActivityIndicator
          accessibilityLabel="地図を読み込んでいます"
          color={colors.primary}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { flex: 1, justifyContent: 'center' },
  imageFrame: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  image: { height: '100%', width: '100%' },
});
