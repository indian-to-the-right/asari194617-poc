import * as SecureStore from 'expo-secure-store';

const key = 'yorimichi-ride.session';
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export function readToken(): Promise<string | null> {
  return SecureStore.getItemAsync(key);
}

export function writeToken(value: string): Promise<void> {
  return SecureStore.setItemAsync(key, value, options);
}

export function removeToken(): Promise<void> {
  return SecureStore.deleteItemAsync(key);
}
