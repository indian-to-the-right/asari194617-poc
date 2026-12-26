import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Maximize } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import MapView, {
  Marker,
  PROVIDER_GOOGLE,
  type Region,
} from 'react-native-maps';

import { Card, GlassSurface, IconButton, State, useTheme } from '../../ui';
import type { MapPoint, MapPreviewProps } from './types';

function nativeMapsConfigured() {
  const config = Constants.expoConfig?.extra;
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient)
    return false;
  const enabled =
    Platform.OS === 'ios'
      ? config?.googleMapsIosEnabled
      : config?.googleMapsAndroidEnabled;
  return enabled === true;
}

function spotRegion(spot: MapPoint): Region {
  return {
    latitude: spot.latitude,
    longitude: spot.longitude,
    latitudeDelta: 0.04,
    longitudeDelta: 0.06,
  };
}

function overviewRegion(spots: MapPoint[]): Region {
  const latitudes = spots.map((spot) => spot.latitude);
  const longitudes = spots.map((spot) => spot.longitude);
  const north = Math.max(...latitudes);
  const south = Math.min(...latitudes);
  const east = Math.max(...longitudes);
  const west = Math.min(...longitudes);

  return {
    latitude: (north + south) / 2,
    longitude: (east + west) / 2,
    latitudeDelta: Math.max(0.04, (north - south) * 1.35),
    longitudeDelta: Math.max(0.06, (east - west) * 1.35),
  };
}

export function MapPreview(props: MapPreviewProps) {
  if (!nativeMapsConfigured()) {
    return (
      props.fallback ?? (
        <Card style={styles.notice}>
          <State
            title="この環境では地図を表示できません"
            message="一覧からスポットを選べます。"
          />
        </Card>
      )
    );
  }

  return <NativeMap {...props} />;
}

function NativeMap({
  height,
  spots,
  selectedSpot,
  focusedSpot,
  onSelect,
}: MapPreviewProps) {
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const { isDark, colors, radius, spacing } = useTheme();
  const overview = useMemo(() => overviewRegion(spots), [spots]);

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        receivedUpdate = true;
        setReduceMotion(enabled);
      },
    );
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (enabled) => {
        if (active && !receivedUpdate) setReduceMotion(enabled);
      },
      () => {},
    );

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (ready && focusedSpot) {
      map.current?.animateToRegion(
        spotRegion(focusedSpot),
        reduceMotion ? 0 : 280,
      );
    }
  }, [focusedSpot, ready, reduceMotion]);

  return (
    <View
      style={[
        styles.mapFrame,
        {
          height,
          backgroundColor: colors.surfaceSubtle,
          borderRadius: radius.lg,
        },
      ]}
    >
      <MapView
        ref={map}
        provider={PROVIDER_GOOGLE}
        initialRegion={focusedSpot ? spotRegion(focusedSpot) : overview}
        userInterfaceStyle={
          Platform.OS === 'ios' ? (isDark ? 'dark' : 'light') : undefined
        }
        style={StyleSheet.absoluteFill}
        loadingEnabled
        loadingBackgroundColor={colors.surfaceSubtle}
        loadingIndicatorColor={colors.primary}
        moveOnMarkerPress={false}
        toolbarEnabled={false}
        showsUserLocation={false}
        showsMyLocationButton={false}
        onMapReady={() => setReady(true)}
      >
        {spots.map((spot) => (
          <Marker
            key={spot.id}
            coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
            title={spot.markerLabel ?? spot.name}
            accessibilityLabel={spot.markerLabel ?? spot.name}
            onPress={() => onSelect(spot.id)}
            pinColor={spot.id === selectedSpot.id ? colors.primary : '#B93F28'}
            zIndex={spot.id === selectedSpot.id ? 1 : 0}
          />
        ))}
      </MapView>
      {ready ? (
        <GlassSurface
          interactive
          style={[styles.resetMap, { top: spacing.sm, left: spacing.sm }]}
        >
          <IconButton
            label="地図全体を表示する"
            variant="plain"
            icon={<Maximize color={colors.text} size={19} />}
            onPress={() =>
              map.current?.animateToRegion(overview, reduceMotion ? 0 : 280)
            }
          />
        </GlassSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { padding: 0 },
  mapFrame: { overflow: 'hidden', width: '100%' },
  resetMap: { position: 'absolute' },
});
