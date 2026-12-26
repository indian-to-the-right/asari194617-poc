import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';

import { riderLocationDriver } from './driver';
import { createRiderLocation } from './model';

export type { RiderLocationStatus } from './model';
export { nearbyQuery, type RiderCoordinates } from './nearby';

const LocationContext = createContext<ReturnType<
  typeof createRiderLocation
> | null>(null);

export function RiderLocationProvider({ children }: PropsWithChildren) {
  const [location] = useState(() => createRiderLocation(riderLocationDriver));

  useEffect(() => {
    if (!AppState.isAvailable) return;

    const listener = AppState.addEventListener('change', (state) => {
      location.setForeground(state === 'active');
    });
    location.setForeground(AppState.currentState === 'active');
    return () => {
      listener?.remove();
      location.setForeground(false);
      location.stopLocation();
    };
  }, [location]);

  return (
    <LocationContext.Provider value={location}>
      {children}
    </LocationContext.Provider>
  );
}

export function useRiderLocation() {
  const location = useContext(LocationContext);
  if (!location) throw new Error('RiderLocationProvider is required.');

  const snapshot = useSyncExternalStore(
    location.subscribe,
    location.getSnapshot,
    location.getServerSnapshot,
  );
  return {
    ...snapshot,
    requestLocation: location.requestLocation,
    stopLocation: location.stopLocation,
  };
}
