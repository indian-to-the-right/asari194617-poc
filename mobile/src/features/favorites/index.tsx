import {
  createContext,
  type PropsWithChildren,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react';

import { api } from '../../api';
import { useSession } from '../../session';
import { createFavoriteStore } from './model';

export { favoriteFor } from './model';

type FavoriteStore = ReturnType<typeof createFavoriteStore>;
const FavoriteContext = createContext<FavoriteStore | null>(null);

export function FavoriteProvider({ children }: PropsWithChildren) {
  const { token } = useSession();
  const store = useMemo(
    () => createFavoriteStore(token, api.setFavorite),
    [token],
  );
  return (
    <FavoriteContext.Provider value={store}>
      {children}
    </FavoriteContext.Provider>
  );
}

export function useFavoriteStore() {
  const store = useContext(FavoriteContext);
  if (!store) throw new Error('FavoriteProvider is required.');
  return store;
}

export function useFavorites() {
  const store = useFavoriteStore();
  const changes = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return {
    changes,
    toggle: store.toggle,
    beginRead: store.beginRead,
    getSnapshot: store.getSnapshot,
  };
}
