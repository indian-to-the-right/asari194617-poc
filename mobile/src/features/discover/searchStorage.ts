import { SEARCH_HISTORY_STORAGE_KEY } from './searchHistory';

export const searchStorage = {
  async read() {
    return globalThis.localStorage?.getItem(SEARCH_HISTORY_STORAGE_KEY) ?? null;
  },
  async write(data: string) {
    globalThis.localStorage?.setItem(SEARCH_HISTORY_STORAGE_KEY, data);
  },
};
