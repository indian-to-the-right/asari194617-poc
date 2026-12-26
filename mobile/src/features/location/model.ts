import { type RiderCoordinates, validCoordinates } from './nearby';

type LocationFailure = 'denied' | 'unavailable';
type LocationAccess = 'ready' | 'idle' | LocationFailure;
export type RiderLocationStatus =
  'idle' | 'requesting' | 'active' | LocationFailure;

export type RiderLocationDriver = {
  prepare: (askPermission: boolean) => Promise<LocationAccess>;
  watch: (
    onPosition: (position: RiderCoordinates) => void,
    onFailure: (failure: LocationFailure) => void,
  ) => Promise<{ remove: () => void }>;
};

const initialLocation = {
  status: 'idle',
  coordinates: null,
} as const;

const firstFixTimeoutMs = 25_000;

export function createRiderLocation(driver: RiderLocationDriver) {
  const listeners = new Set<() => void>();
  let snapshot: {
    status: RiderLocationStatus;
    coordinates: RiderCoordinates | null;
  } = initialLocation;
  let enabled = false;
  let foreground = false;
  let generation = 0;
  let subscription:
    Awaited<ReturnType<RiderLocationDriver['watch']>> | undefined;
  let firstFixTimer: ReturnType<typeof setTimeout> | undefined;
  let permissionPrompt: Promise<LocationAccess> | undefined;

  function publish(
    status: RiderLocationStatus,
    coordinates: RiderCoordinates | null = null,
  ) {
    if (
      snapshot.status === status &&
      snapshot.coordinates?.latitude === coordinates?.latitude &&
      snapshot.coordinates?.longitude === coordinates?.longitude
    ) {
      return;
    }

    snapshot = { status, coordinates };
    listeners.forEach((listener) => listener());
  }

  function cancelFirstFixTimeout() {
    clearTimeout(firstFixTimer);
    firstFixTimer = undefined;
  }

  function cancelWatch() {
    generation += 1;
    cancelFirstFixTimeout();
    const previous = subscription;
    subscription = undefined;
    previous?.remove();
  }

  function prepare(askPermission: boolean) {
    if (permissionPrompt) return permissionPrompt;
    if (!askPermission) return driver.prepare(false);

    // The permission sheet may move the app out of the foreground briefly.
    // A resume can continue waiting for the same dialog result.
    permissionPrompt = driver.prepare(true).finally(() => {
      permissionPrompt = undefined;
    });
    return permissionPrompt;
  }

  async function start(askPermission: boolean) {
    const attempt = ++generation;
    publish('requesting');

    function fail(status: Exclude<LocationAccess, 'ready'>) {
      if (generation !== attempt) return;
      enabled = false;
      cancelWatch();
      publish(status);
    }

    try {
      const access = await prepare(askPermission);
      if (generation !== attempt) return;
      if (access !== 'ready') {
        fail(access);
        return;
      }

      firstFixTimer = setTimeout(() => fail('unavailable'), firstFixTimeoutMs);
      const listener = await driver.watch((coordinates) => {
        if (generation !== attempt || !validCoordinates(coordinates)) return;
        cancelFirstFixTimeout();
        publish('active', coordinates);
      }, fail);
      if (generation !== attempt) listener.remove();
      else subscription = listener;
    } catch {
      fail('unavailable');
    }
  }

  function setForeground(active: boolean) {
    if (active === foreground) return;
    foreground = active;
    if (!active) {
      cancelWatch();
      publish('idle');
    } else if (enabled) {
      void start(false);
    }
  }

  async function requestLocation() {
    if (
      !foreground ||
      snapshot.status === 'requesting' ||
      snapshot.status === 'active'
    ) {
      return;
    }

    enabled = true;
    await start(true);
  }

  function stopLocation() {
    enabled = false;
    cancelWatch();
    publish('idle');
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initialLocation,
    setForeground,
    requestLocation,
    stopLocation,
  };
}
