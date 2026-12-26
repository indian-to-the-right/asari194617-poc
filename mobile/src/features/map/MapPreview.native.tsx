import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import MapView, {
  Marker,
  PROVIDER_GOOGLE,
  type Region,
} from 'react-native-maps';

import { Card, State, useTheme } from '../../ui';
import type { MapCoordinates, MapPoint, MapPreviewProps } from './types';

export function canCenterMapOnLocation() {
  const config = Constants.expoConfig?.extra;
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient)
    return false;
  const enabled =
    Platform.OS === 'ios'
      ? config?.googleMapsIosEnabled
      : config?.googleMapsAndroidEnabled;
  return enabled === true;
}

function spotRegion(spot: MapCoordinates): Region {
  return {
    latitude: spot.latitude,
    longitude: spot.longitude,
    latitudeDelta: 0.04,
    longitudeDelta: 0.06,
  };
}

function overviewRegion(spots: MapPoint[]): Region {
  if (!spots.length)
    return spotRegion({ latitude: 37.916, longitude: 139.036 });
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
  if (!canCenterMapOnLocation()) {
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.notice,
          {
            paddingTop: props.mapPadding.top,
            paddingBottom: props.mapPadding.bottom,
          },
        ]}
      >
        {props.fallback ?? (
          <Card>
            <State
              title="この環境では地図を表示できません"
              message="下の一覧からスポットを選べます。"
            />
          </Card>
        )}
      </View>
    );
  }

  return <NativeMap {...props} />;
}

function NativeMap({
  spots,
  selectedSpot,
  focusedSpot,
  onSelect,
  currentLocation,
  centerRequest,
  mapPadding,
}: MapPreviewProps) {
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const reduceMotion = useRef(true);
  const { isDark, colors } = useTheme();
  const lastCenterRequest = useRef(0);
  const fittedSpots = useRef(spots.length > 0);
  const overview = useMemo(() => overviewRegion(spots), [spots]);
  const latitude = focusedSpot?.latitude;
  const longitude = focusedSpot?.longitude;

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        receivedUpdate = true;
        reduceMotion.current = enabled;
      },
    );
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (enabled) => {
        if (active && !receivedUpdate) reduceMotion.current = enabled;
      },
      () => {},
    );

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (ready && latitude !== undefined && longitude !== undefined) {
      map.current?.animateToRegion(
        spotRegion({ latitude, longitude }),
        reduceMotion.current ? 0 : 280,
      );
    }
  }, [latitude, longitude, ready]);

  useEffect(() => {
    if (!ready || fittedSpots.current || !spots.length) return;
    fittedSpots.current = true;
    if (latitude === undefined && centerRequest === 0) {
      map.current?.animateToRegion(overview, reduceMotion.current ? 0 : 280);
    }
  }, [centerRequest, latitude, overview, ready, spots.length]);

  useEffect(() => {
    if (
      !ready ||
      !currentLocation ||
      lastCenterRequest.current === centerRequest
    )
      return;
    lastCenterRequest.current = centerRequest;
    map.current?.animateToRegion(
      spotRegion(currentLocation),
      reduceMotion.current ? 0 : 280,
    );
  }, [centerRequest, currentLocation, ready]);

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: colors.surfaceSubtle },
      ]}
    >
      <MapView
        ref={map}
        provider={PROVIDER_GOOGLE}
        initialRegion={focusedSpot ? spotRegion(focusedSpot) : overview}
        mapPadding={mapPadding}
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
        zoomControlEnabled={false}
        onMapReady={() => setReady(true)}
      >
        {spots.map((spot) => (
          <Marker
            key={spot.id}
            coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
            title={spot.markerLabel ?? spot.name}
            accessibilityLabel={spot.markerLabel ?? spot.name}
            onPress={() => onSelect(spot.id)}
            pinColor={spot.id === selectedSpot?.id ? colors.primary : '#B93F28'}
            zIndex={spot.id === selectedSpot?.id ? 1 : 0}
          />
        ))}
        {currentLocation ? (
          <Marker
            anchor={{ x: 0.5, y: 0.5 }}
            coordinate={currentLocation}
            title="現在地"
            accessibilityLabel="現在地"
            zIndex={2}
          >
            <View
              style={[
                styles.currentLocation,
                {
                  backgroundColor: colors.primary,
                  borderColor: colors.surface,
                },
              ]}
            />
          </Marker>
        ) : null}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { justifyContent: 'center', paddingHorizontal: 16 },
  currentLocation: { width: 16, height: 16, borderRadius: 8, borderWidth: 3 },
});
