import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';

import { ApiError, api } from '../../api';
import { Card, State, useTheme } from '../../ui';
import type { MapPreviewProps } from './types';

export function MapPreview({
  height,
  selectedSpot,
  token,
  onRequireAccount,
  fallback,
}: MapPreviewProps) {
  const { isDark } = useTheme();

  if (fallback !== undefined) return fallback;

  if (!token) {
    return (
      <Card style={styles.notice}>
        <State
          title="地図を見るにはログインしてください"
          actionLabel="ログインする"
          onAction={onRequireAccount}
        />
      </Card>
    );
  }

  return (
    <StaticMap
      key={`${selectedSpot.id}:${isDark}`}
      height={height}
      spotId={selectedSpot.id}
      spotName={selectedSpot.name}
      token={token}
      dark={isDark}
    />
  );
}

type StaticMapProps = {
  height: number;
  spotId: number;
  spotName: string;
  token: string;
  dark: boolean;
};

type ImageResult =
  | { token: string; revision: number; url: string }
  | { token: string; revision: number; error: string; canRetry: boolean };

function StaticMap({ height, spotId, spotName, token, dark }: StaticMapProps) {
  const [revision, setRevision] = useState(0);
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
        actionLabel={result.canRetry ? '再読み込みする' : undefined}
        onAction={
          result.canRetry
            ? () => setRevision((previous) => previous + 1)
            : undefined
        }
      />
    );
  }

  return (
    <GoogleMapImage
      height={height}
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
  height: number;
  url: string;
  spotName: string;
  onError: () => void;
};

function GoogleMapImage({
  height,
  url,
  spotName,
  onError,
}: GoogleMapImageProps) {
  const [loaded, setLoaded] = useState(false);
  const { colors, radius } = useTheme();

  return (
    <View
      style={[
        styles.imageFrame,
        {
          height,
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
        style={[StyleSheet.absoluteFill, { height, width: '100%' }]}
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
  notice: { padding: 0 },
  imageFrame: { alignItems: 'center', justifyContent: 'center' },
});
