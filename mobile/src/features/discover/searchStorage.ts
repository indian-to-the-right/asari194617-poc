import { SEARCH_HISTORY_STORAGE_KEY } from './searchHistory';

export const searchStorage = {
  async read() {
    return globalThis.localStorage?.getItem(SEARCH_HISTORY_STORAGE_KEY) ?? null;
  },
  async write(data: string) {
    const storage = globalThis.localStorage;
    if (!storage) throw new Error('Search history storage is unavailable');
    storage.setItem(SEARCH_HISTORY_STORAGE_KEY, data);
  },
};
