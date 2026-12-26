import { Link } from 'expo-router';
import { ExternalLink } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { api, type Spot, type SpotPhoto } from '@/api';
import { Row, ThemedText, useTheme } from '@/ui';

type HttpsUrl = `https://${string}`;
type PhotoVariant = 'compact' | 'featured' | 'detail';
type PhotoProps = {
  spot: Pick<Spot, 'id' | 'name' | 'has_photo'>;
  variant: PhotoVariant;
};

const heights = { compact: 104, featured: 144, detail: 196 } as const;

function httpsUrl(value: string | null): HttpsUrl | null {
  if (!value) return null;

  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? (url.href as HttpsUrl)
      : null;
  } catch {
    return null;
  }
}

export function PlacePhoto({ spot, variant }: PhotoProps) {
  const { id, name, has_photo: available } = spot;
  const maxWidth = variant === 'detail' ? 960 : 400;
  const requestKey = `${id}:${maxWidth}`;
  const [loaded, setLoaded] = useState<{ key: string; photo: SpotPhoto }>();

  useEffect(() => {
    if (!available) return;

    const controller = new AbortController();
    void api
      .getSpotPhoto(id, maxWidth, controller.signal)
      .then((photo) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, photo });
      })
      .catch(() => {
        // A missing photo leaves the spot information visible.
      });
    return () => controller.abort();
  }, [available, id, maxWidth, requestKey]);

  if (!available || loaded?.key !== requestKey) return null;

  const image = httpsUrl(loaded.photo.url);
  const source = httpsUrl(loaded.photo.google_maps_uri);
  if (!image || !source) return null;

  return (
    <AttributedPhoto
      attributions={loaded.photo.attributions}
      image={image}
      key={image}
      name={name}
      source={source}
      variant={variant}
    />
  );
}

function AttributedPhoto({
  attributions,
  image,
  name,
  source,
  variant,
}: {
  attributions: SpotPhoto['attributions'];
  image: HttpsUrl;
  name: string;
  source: HttpsUrl;
  variant: PhotoVariant;
}) {
  const { colors, isDark, radius, spacing } = useTheme();
  const [failed, setFailed] = useState(false);
  if (failed) return null;

  return (
    <View
      style={[
        styles.frame,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radius.md,
          marginHorizontal: variant === 'detail' ? 0 : spacing.md,
          marginBottom: variant === 'detail' ? 0 : spacing.md,
        },
      ]}
    >
      <Image
        accessibilityLabel={`${name}の写真`}
        accessible
        onError={() => setFailed(true)}
        resizeMode="contain"
        source={{ uri: image, cache: 'reload' }}
        style={[
          styles.photo,
          { backgroundColor: colors.surfaceSubtle, height: heights[variant] },
        ]}
      />
      <Row style={[styles.credits, { gap: spacing.sm }]}>
        <Link asChild href={source} rel="noopener noreferrer" target="_blank">
          <Pressable
            accessibilityLabel="Google Mapsで元の写真を見る"
            accessibilityRole="link"
            style={styles.sourceLink}
          >
            <Image
              accessibilityLabel="Google Maps"
              accessible
              resizeMode="contain"
              source={
                isDark
                  ? require('./assets/google-maps-white.png')
                  : require('./assets/google-maps-dark-gray.png')
              }
              style={styles.logo}
            />
            <ExternalLink aria-hidden color={colors.mutedText} size={14} />
          </Pressable>
        </Link>
        {attributions.map((attribution, index) => (
          <PhotoAuthor
            attribution={attribution}
            key={`${attribution.display_name}:${attribution.uri}:${index}`}
          />
        ))}
      </Row>
    </View>
  );
}

function PhotoAuthor({
  attribution,
}: {
  attribution: SpotPhoto['attributions'][number];
}) {
  const { colors, spacing } = useTheme();
  const profile = httpsUrl(attribution.uri);
  const avatar = httpsUrl(attribution.photo_uri);
  const [imageFailed, setImageFailed] = useState(false);
  const contents = (
    <>
      {avatar && !imageFailed ? (
        <Image
          accessible={false}
          onError={() => setImageFailed(true)}
          source={{ uri: avatar, cache: 'reload' }}
          style={styles.avatar}
        />
      ) : null}
      <ThemedText
        style={[styles.authorName, profile && { color: colors.primary }]}
        tone="muted"
        variant="caption"
      >
        {attribution.display_name}
      </ThemedText>
    </>
  );

  if (!profile) {
    return <Row style={[styles.author, { gap: spacing.xs }]}>{contents}</Row>;
  }

  return (
    <Link asChild href={profile} rel="noopener noreferrer" target="_blank">
      <Pressable
        accessibilityLabel={`${attribution.display_name}のプロフィールを開く`}
        accessibilityRole="link"
        style={[styles.author, { gap: spacing.xs }]}
      >
        {contents}
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  frame: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  photo: { width: '100%' },
  credits: { flexWrap: 'wrap', paddingRight: 10 },
  sourceLink: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    minHeight: 44,
    paddingBottom: 5,
    paddingHorizontal: 10,
    paddingTop: 10,
  },
  logo: { height: 18, width: 98 },
  author: {
    alignItems: 'center',
    flexDirection: 'row',
    maxWidth: '100%',
    minHeight: 44,
    paddingHorizontal: 4,
  },
  authorName: { flexShrink: 1 },
  avatar: { borderRadius: 10, height: 20, width: 20 },
});
