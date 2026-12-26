import type { RiderLocationDriver } from './model';

export const riderLocationDriver: RiderLocationDriver = {
  async prepare(askPermission) {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return 'unavailable';
    }
    if (askPermission) return 'ready';

    try {
      const permission = await navigator.permissions?.query({
        name: 'geolocation',
      });
      if (permission?.state === 'granted') return 'ready';
      if (permission?.state === 'denied') return 'denied';
    } catch {
      // Some browsers cannot inspect geolocation permission without prompting.
    }
    return 'idle';
  },
  async watch(onPosition, onFailure) {
    const geolocation = navigator.geolocation;
    const id = geolocation.watchPosition(
      ({ coords: { latitude, longitude } }) =>
        onPosition({ latitude, longitude }),
      ({ code }) => onFailure(code === 1 ? 'denied' : 'unavailable'),
      { enableHighAccuracy: false, maximumAge: 10_000, timeout: 20_000 },
    );
    return { remove: () => geolocation.clearWatch(id) };
  },
};
