import * as SecureStore from 'expo-secure-store';

import { SEARCH_HISTORY_STORAGE_KEY } from './searchHistory';

const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const searchStorage = {
  read: () => SecureStore.getItemAsync(SEARCH_HISTORY_STORAGE_KEY),
  write: (data: string) =>
    SecureStore.setItemAsync(SEARCH_HISTORY_STORAGE_KEY, data, options),
};
