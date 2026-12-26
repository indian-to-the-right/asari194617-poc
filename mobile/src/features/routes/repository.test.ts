import { describe, expect, it, vi } from 'vitest';

import {
  createRouteStore,
  maximumSavedRoutes,
  type RouteStorage,
} from './repository';

const input = {
  label: '海沿いを走る',
  origin: '長岡駅',
  destination: '寺泊魚の市場通り',
};

function setup() {
  const slots = new Map<number, string>();
  const storage = {
    read: vi.fn(async (slot: number) => slots.get(slot) ?? null),
    write: vi.fn(async (slot: number, raw: string) => {
      slots.set(slot, raw);
    }),
    remove: vi.fn(async (slot: number) => {
      slots.delete(slot);
    }),
  };
  let nextId = 0;
  const store = createRouteStore(
    storage,
    () => String(++nextId),
    () => 100,
  );
  return { slots, storage, store };
}

describe('the local route store', () => {
  it('loads valid records and skips corrupted values while preserving other routes', async () => {
    const { slots, storage, store } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    slots.set(0, JSON.stringify({ id: '1', addedAt: 100, ...input }));
    slots.set(1, 'invalid JSON');
    slots.set(2, JSON.stringify({ id: '', addedAt: 10, ...input }));
    slots.set(
      3,
      JSON.stringify({ id: 'x', addedAt: 10, ...input, origin: '' }),
    );
    slots.set(4, JSON.stringify({ id: 'x', addedAt: 10, label: 5 }));
    slots.set(5, 'null');

    expect(store.getServerSnapshot()).toEqual({
      status: 'loading',
      routes: [],
    });
    const loading = store.reload();
    expect(store.reload()).toBe(loading);
    await loading;
    expect(storage.read).toHaveBeenCalledTimes(maximumSavedRoutes);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
      status: 'ready',
      routes: [{ id: '1', ...input }],
    });
    unsubscribe();
    await store.reload();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('saves, updates, and deletes one record at a time, even on repeated calls', async () => {
    const { store, storage, slots } = setup();
    const [first, repeated] = await Promise.all([
      store.save(input),
      store.save({ ...input, origin: '  長岡駅  ' }),
    ]);
    expect(first).toEqual(repeated);
    expect(storage.write).toHaveBeenCalledTimes(1);

    const second = await store.save({ ...input, label: '山を走る' });
    const edited = await store.save({ ...input, origin: '新潟駅' }, first.id);
    await store.save(edited, edited.id);
    expect(storage.write).toHaveBeenCalledTimes(3);
    expect(edited.id).toBe(first.id);
    expect(store.getSnapshot().routes).toEqual([second, edited]);

    await Promise.all([store.remove(first.id), store.remove(first.id)]);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(slots.size).toBe(1);
    expect(store.getSnapshot().routes).toEqual([second]);
  });

  it('keeps the prior snapshot after an unsuccessful write or deletion', async () => {
    const { store, storage } = setup();
    await store.reload();
    const denied = new Error('device storage denied');
    storage.write.mockRejectedValueOnce(denied);
    await expect(store.save(input)).rejects.toBe(denied);
    expect(store.getSnapshot().routes).toEqual([]);

    const saved = await store.save(input);
    storage.remove.mockRejectedValueOnce(denied);
    await expect(store.remove(saved.id)).rejects.toBe(denied);
    expect(store.getSnapshot().routes).toEqual([saved]);
    await store.remove(saved.id);
    expect(store.getSnapshot().routes).toEqual([]);
  });

  it('reports failed reads and recovers after a retry', async () => {
    const { store, storage } = setup();
    storage.read.mockRejectedValueOnce(new Error('storage locked'));
    await store.reload();
    expect(store.getSnapshot().status).toBe('error');
    await store.reload();
    expect(store.getSnapshot().status).toBe('ready');
  });

  it('rejects invalid values, removed records, and additions to a full store', async () => {
    const { store } = setup();
    await expect(store.save({ ...input, origin: '' })).rejects.toMatchObject({
      reason: 'invalid',
    });
    await expect(store.save(input, 'removed')).rejects.toMatchObject({
      reason: 'missing',
    });
    for (let index = 0; index < maximumSavedRoutes; index++) {
      await store.save({ ...input, label: `経路 ${index}` });
    }
    await expect(store.save(input)).rejects.toMatchObject({ reason: 'full' });
    expect(store.getSnapshot().routes).toHaveLength(maximumSavedRoutes);
  });

  it('uses a storage-provided cross-tab lock around reads and writes', async () => {
    const { storage } = setup();
    let lockTaken = false;
    const withLock: NonNullable<RouteStorage['withLock']> = async (task) => {
      lockTaken = true;
      try {
        return await task();
      } finally {
        lockTaken = false;
      }
    };
    storage.read.mockImplementation(async () => {
      expect(lockTaken).toBe(true);
      return null;
    });
    storage.write.mockImplementation(async () => {
      expect(lockTaken).toBe(true);
    });
    const store = createRouteStore({ ...storage, withLock }, () => 'route');

    await store.save(input);
    expect(lockTaken).toBe(false);
  });
});
