import * as Location from 'expo-location';

import type { RiderLocationDriver } from './model';

export const riderLocationDriver: RiderLocationDriver = {
  async prepare(askPermission) {
    const permission = await (askPermission
      ? Location.requestForegroundPermissionsAsync()
      : Location.getForegroundPermissionsAsync());
    if (!permission.granted) return 'denied';
    return (await Location.hasServicesEnabledAsync()) ? 'ready' : 'unavailable';
  },
  watch(onPosition, onFailure) {
    return Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        distanceInterval: 100,
        timeInterval: 5_000,
        mayShowUserSettingsDialog: false,
      },
      ({ coords: { latitude, longitude } }) =>
        onPosition({ latitude, longitude }),
      () => onFailure('unavailable'),
    );
  },
};
