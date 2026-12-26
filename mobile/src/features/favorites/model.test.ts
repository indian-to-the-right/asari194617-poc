import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../api';
import { createFavoriteStore, favoriteFor } from './model';

describe.each([false, true])('changing a spot with saved=%s', (saved) => {
  const spot = { id: 5, saved };

  it('shares a pending detail action with search and reconciles reads on either side of completion', async () => {
    const request = Promise.withResolvers<void>();
    const save = vi.fn().mockReturnValue(request.promise);
    const store = createFavoriteStore('session', save);
    const search = () => favoriteFor(store.getSnapshot(), spot);
    const notify = vi.fn();
    const unsubscribe = store.subscribe(notify);

    const completion = store.toggle(spot);
    const readAfterBack = store.beginRead();
    const slowRead = store.beginRead();
    readAfterBack([spot]);
    expect(search()).toEqual({ saved, pending: true });

    await store.toggle(spot);
    expect(save).toHaveBeenCalledExactlyOnceWith(5, !saved, 'session');

    request.resolve();
    await completion;
    expect(search()).toEqual({ saved: !saved, pending: false });
    slowRead([spot]);
    expect(search()).toEqual({ saved: !saved, pending: false });
    expect(notify).toHaveBeenLastCalledWith(!saved);
    expect(notify).toHaveBeenCalledTimes(2);
    unsubscribe();
    store.beginRead()([spot]);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(search()).toEqual({ saved, pending: false });
  });

  it('clears the search error after a successful retry from detail', async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('network'))
      .mockResolvedValueOnce(undefined);
    const store = createFavoriteStore('session', save);
    const status = () => favoriteFor(store.getSnapshot(), spot);
    await store.toggle(spot);
    store.beginRead()([spot]);
    expect(status()).toEqual({
      saved,
      pending: false,
      error: expect.any(String),
    });
    const retry = store.toggle(spot);
    expect(status()).toEqual({ saved, pending: true });
    await retry;
    store.beginRead()([{ ...spot, saved: !saved }]);
    expect(status()).toEqual({ saved: !saved, pending: false });
    expect(save.mock.calls).toEqual([
      [5, !saved, 'session'],
      [5, !saved, 'session'],
    ]);
  });
});

it('keeps a newer observation even if an earlier response arrives last', async () => {
  const store = createFavoriteStore('session', vi.fn());
  const spot = { id: 3, saved: false };
  await store.toggle(spot);
  const earlier = store.beginRead();
  store.beginRead()([spot, { id: 4, saved: true }]);
  earlier([{ ...spot, saved: true }]);
  expect(store.getSnapshot().get(3)?.saved).toBe(false);
  expect(store.getSnapshot().has(4)).toBe(false);
});

it('isolates pending actions by spot and by session', async () => {
  const first = Promise.withResolvers<void>();
  const save = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(undefined);
  const old = createFavoriteStore('first', save);
  const guest = createFavoriteStore(null, save);
  const current = createFavoriteStore('second', save);
  const spot = { id: 1, saved: true };
  const request = old.toggle(spot);
  await old.toggle({ id: 2, saved: true });
  expect(old.getSnapshot().get(2)).toEqual({
    saved: false,
    pending: false,
  });
  await guest.toggle(spot);
  expect(guest.getSnapshot().size).toBe(0);
  expect(current.getSnapshot().size).toBe(0);
  await current.toggle({ id: 1, saved: false });
  first.reject(new Error('offline'));
  await request;
  expect(old.getSnapshot().get(1)?.error).toBeTruthy();
  expect(current.getSnapshot().get(1)).toEqual({
    saved: true,
    pending: false,
  });
  expect(save.mock.calls).toEqual([
    [1, false, 'first'],
    [2, false, 'first'],
    [1, true, 'second'],
  ]);
});
