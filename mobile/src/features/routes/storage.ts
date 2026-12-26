import type { RouteStorage } from './repository';

const prefix = 'yorimichi-ride.routes-v1.';
const key = (slot: number) => `${prefix}${slot}`;

export const routeStorage: RouteStorage = {
  async read(slot) {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key(slot));
  },
  async write(slot, value) {
    window.localStorage.setItem(key(slot), value);
  },
  async remove(slot) {
    window.localStorage.removeItem(key(slot));
  },
  async withLock(task) {
    return navigator.locks ? navigator.locks.request(prefix, task) : task();
  },
  watch(refresh) {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  },
};
