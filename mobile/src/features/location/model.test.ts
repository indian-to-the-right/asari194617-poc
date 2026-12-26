import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRiderLocation, type RiderLocationDriver } from './model';

const locationA = { latitude: 37.92, longitude: 139.04 };
const locationB = { latitude: 37.98, longitude: 139.08 };

function setup() {
  type Callbacks = Parameters<RiderLocationDriver['watch']>;
  const watches: {
    move: Callbacks[0];
    fail: Callbacks[1];
    remove: ReturnType<typeof vi.fn>;
  }[] = [];
  const prepare = vi
    .fn<RiderLocationDriver['prepare']>()
    .mockResolvedValue('ready');
  const watch = vi
    .fn<RiderLocationDriver['watch']>()
    .mockImplementation(async (move, fail) => {
      const entry = { move, fail, remove: vi.fn() };
      watches.push(entry);
      return entry;
    });
  const model = createRiderLocation({ prepare, watch });
  model.setForeground(true);
  return { model, prepare, watch, watches };
}

afterEach(() => vi.useRealTimers());

describe('foreground rider location', () => {
  it('starts only after a request and publishes valid fixes until stopped', async () => {
    const { model, prepare, watch, watches } = setup();
    const subscriber = vi.fn();
    const unsubscribe = model.subscribe(subscriber);
    expect(model.getSnapshot()).toEqual({ status: 'idle', coordinates: null });
    expect(prepare).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();

    await Promise.all([model.requestLocation(), model.requestLocation()]);
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot()).toEqual({
      status: 'requesting',
      coordinates: null,
    });

    watches[0].move({ latitude: 101, longitude: 0 });
    expect(model.getSnapshot().coordinates).toBeNull();
    watches[0].move(locationA);
    expect(model.getSnapshot()).toEqual({
      status: 'active',
      coordinates: locationA,
    });
    watches[0].move({ ...locationA });
    expect(subscriber).toHaveBeenCalledTimes(2);

    model.stopLocation();
    expect(watches[0].remove).toHaveBeenCalledOnce();
    unsubscribe();
    watches[0].move(locationB);
    watches[0].fail('unavailable');
    expect(model.getSnapshot()).toEqual({ status: 'idle', coordinates: null });
    expect(subscriber).toHaveBeenCalledTimes(3);
    expect(model.getServerSnapshot()).toEqual({
      status: 'idle',
      coordinates: null,
    });
  });

  it('stops watching in the background and checks permission on resume', async () => {
    const { model, prepare, watch, watches } = setup();
    await model.requestLocation();
    watches[0].move(locationA);

    model.setForeground(false);
    expect(watches[0].remove).toHaveBeenCalledOnce();
    expect(model.getSnapshot()).toEqual({ status: 'idle', coordinates: null });
    await model.requestLocation();
    expect(prepare).toHaveBeenCalledTimes(1);

    model.setForeground(true);
    await vi.waitFor(() => expect(watch).toHaveBeenCalledTimes(2));
    expect(prepare).toHaveBeenNthCalledWith(2, false);
    watches[0].move(locationA);
    expect(model.getSnapshot().coordinates).toBeNull();
    watches[1].move(locationB);
    expect(model.getSnapshot().coordinates).toEqual(locationB);

    model.stopLocation();
    model.setForeground(false);
    model.setForeground(true);
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('reuses a permission prompt across an interruption without starting two watches', async () => {
    const { model, prepare, watch, watches } = setup();
    let finishPrompt: (value: 'ready') => void = () => undefined;
    prepare.mockImplementationOnce(
      () => new Promise((resolve) => (finishPrompt = resolve)),
    );

    const request = model.requestLocation();
    model.setForeground(false);
    model.setForeground(true);
    finishPrompt('ready');
    await request;
    await vi.waitFor(() => expect(watch).toHaveBeenCalledOnce());
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true);
    watches[0].move(locationB);
    expect(model.getSnapshot().coordinates).toEqual(locationB);
    model.stopLocation();
  });

  it('cleans up a delayed watch after the user stops location', async () => {
    const { model, watch } = setup();
    let finishWatch: (value: { remove: () => void }) => void = () => undefined;
    const remove = vi.fn();
    watch.mockImplementationOnce(
      () => new Promise((resolve) => (finishWatch = resolve)),
    );
    const request = model.requestLocation();
    await vi.waitFor(() => expect(watch).toHaveBeenCalledOnce());

    model.stopLocation();
    finishWatch({ remove });
    await request;
    expect(remove).toHaveBeenCalledOnce();
    expect(model.getSnapshot().coordinates).toBeNull();
  });

  it.each(['denied', 'unavailable', 'idle'] as const)(
    'reports %s without a watch, and can retry explicitly',
    async (reason) => {
      const { model, prepare, watch } = setup();
      prepare.mockResolvedValueOnce(reason);
      await model.requestLocation();
      expect(watch).not.toHaveBeenCalled();
      expect(model.getSnapshot()).toEqual({
        status: reason,
        coordinates: null,
      });
      await model.requestLocation();
      expect(watch).toHaveBeenCalledOnce();
      model.stopLocation();
    },
  );

  it('clears coordinates and stops on an error from an active watch', async () => {
    const { model, watches } = setup();
    await model.requestLocation();
    watches[0].move(locationA);
    watches[0].fail('denied');
    expect(model.getSnapshot()).toEqual({
      status: 'denied',
      coordinates: null,
    });
    expect(watches[0].remove).toHaveBeenCalledOnce();
  });

  it('reports unavailability when a location watch cannot be started', async () => {
    const { model, watch } = setup();
    watch.mockRejectedValueOnce(new Error('Location unavailable'));
    await model.requestLocation();
    expect(model.getSnapshot()).toEqual({
      status: 'unavailable',
      coordinates: null,
    });
  });

  it('stops a watch that never produced a fix', async () => {
    vi.useFakeTimers();
    const { model, watches } = setup();
    await model.requestLocation();
    vi.advanceTimersByTime(25_000);
    expect(model.getSnapshot()).toEqual({
      status: 'unavailable',
      coordinates: null,
    });
    expect(watches[0].remove).toHaveBeenCalledOnce();
  });
});
