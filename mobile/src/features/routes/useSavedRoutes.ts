import { randomUUID } from 'expo-crypto';
import { useEffect, useSyncExternalStore } from 'react';

import { createRouteStore } from './repository';
import { routeStorage } from './storage';

const store = createRouteStore(routeStorage, randomUUID);

export function useSavedRoutes() {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );

  useEffect(() => {
    void store.reload();
    return routeStorage.watch?.(() => void store.reload());
  }, []);

  return {
    ...snapshot,
    reload: store.reload,
    save: store.save,
    remove: store.remove,
  };
}
