import { validateRouteDraft, type RouteDraft, type SavedRoute } from './model';

export const maximumSavedRoutes = 12;

export type RouteStorage = {
  read: (slot: number) => Promise<string | null>;
  write: (slot: number, value: string) => Promise<void>;
  remove: (slot: number) => Promise<void>;
  withLock?: <Result>(task: () => Promise<Result>) => Promise<Result>;
  watch?: (refresh: () => void) => () => void;
};

type StoredRoute = SavedRoute & { addedAt: number };
type Snapshot = {
  status: 'loading' | 'ready' | 'error';
  routes: readonly SavedRoute[];
};

export class RouteSaveError extends Error {
  constructor(readonly reason: 'full' | 'missing' | 'invalid') {
    super(reason);
    this.name = 'RouteSaveError';
  }
}

function parseRoute(raw: string | null): StoredRoute | null {
  if (!raw) return null;
  try {
    const route = JSON.parse(raw);
    if (
      typeof route?.id !== 'string' ||
      !route.id ||
      typeof route.label !== 'string' ||
      typeof route.origin !== 'string' ||
      typeof route.destination !== 'string' ||
      !Number.isSafeInteger(route.addedAt)
    ) {
      return null;
    }
    const { draft, errors } = validateRouteDraft(route);
    if (Object.keys(errors).length) return null;
    return { id: route.id, addedAt: route.addedAt, ...draft };
  } catch {
    return null;
  }
}

function sameRoute(a: RouteDraft, b: RouteDraft) {
  return (
    a.label === b.label &&
    a.origin === b.origin &&
    a.destination === b.destination
  );
}

function publicRoute({
  id,
  label,
  origin,
  destination,
}: StoredRoute): SavedRoute {
  return { id, label, origin, destination };
}

export function createRouteStore(
  storage: RouteStorage,
  makeId: () => string,
  now = Date.now,
) {
  const initial: Snapshot = { status: 'loading', routes: [] };
  let snapshot = initial;
  let pending: Promise<unknown> = Promise.resolve();
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }

  function enqueue<Result>(task: () => Promise<Result>) {
    const result = pending.then(() =>
      storage.withLock ? storage.withLock(task) : task(),
    );
    pending = result.catch(() => undefined);
    return result;
  }

  async function readSlots() {
    return Promise.all(
      Array.from({ length: maximumSavedRoutes }, async (_, slot) =>
        parseRoute(await storage.read(slot)),
      ),
    );
  }

  function showRoutes(slots: (StoredRoute | null)[]) {
    const routes = slots
      .filter((route): route is StoredRoute => route !== null)
      .sort((a, b) => b.addedAt - a.addedAt)
      .map(publicRoute);
    publish({ status: 'ready', routes });
  }

  function reload() {
    if (loading) return loading;
    loading = enqueue(async () => {
      showRoutes(await readSlots());
    })
      .catch(() => publish({ ...snapshot, status: 'error' }))
      .finally(() => {
        loading = undefined;
      });
    return loading;
  }

  function save(input: RouteDraft, id?: string) {
    return enqueue(async () => {
      const { draft, errors } = validateRouteDraft(input);
      if (Object.keys(errors).length) throw new RouteSaveError('invalid');

      const slots = await readSlots();
      if (id !== undefined) {
        const index = slots.findIndex((route) => route?.id === id);
        const previous = slots[index];
        if (!previous) throw new RouteSaveError('missing');
        const updated = { ...previous, ...draft };
        if (!sameRoute(previous, draft)) {
          await storage.write(index, JSON.stringify(updated));
          slots[index] = updated;
        }
        showRoutes(slots);
        return publicRoute(updated);
      }

      const duplicate = slots.find((route) => route && sameRoute(route, draft));
      if (duplicate) {
        showRoutes(slots);
        return publicRoute(duplicate);
      }

      const index = slots.indexOf(null);
      if (index < 0) throw new RouteSaveError('full');
      // Preserve insertion order if two records are written in the same tick.
      const addedAt = Math.max(
        now(),
        ...slots.flatMap((route) => (route ? [route.addedAt + 1] : [])),
      );
      const created = { id: makeId(), addedAt, ...draft };
      await storage.write(index, JSON.stringify(created));
      slots[index] = created;
      showRoutes(slots);
      return publicRoute(created);
    });
  }

  function remove(id: string) {
    return enqueue(async () => {
      const slots = await readSlots();
      const index = slots.findIndex((route) => route?.id === id);
      if (index >= 0) {
        await storage.remove(index);
        slots[index] = null;
      }
      showRoutes(slots);
    });
  }

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reload,
    save,
    remove,
  };
}
