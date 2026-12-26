import * as SecureStore from 'expo-secure-store';

import type { RouteStorage } from './repository';

const key = (slot: number) => `yorimichi-ride.routes-v1.${slot}`;
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const routeStorage: RouteStorage = {
  read: (slot) => SecureStore.getItemAsync(key(slot)),
  write: (slot, value) => SecureStore.setItemAsync(key(slot), value, options),
  remove: (slot) => SecureStore.deleteItemAsync(key(slot)),
};
