import { describe, expect, it, vi } from 'vitest';

import { createOnboardingModel } from './model';

function createMemoryStorage(initial: string | null = null) {
  let value = initial;
  return {
    read: vi.fn(async () => value),
    write: vi.fn(async (next: string) => {
      value = next;
    }),
  };
}

describe('onboarding progress', () => {
  it.each([null, 'stale-format'])(
    'starts with the route when storage contains %s',
    async (stored) => {
      const storage = createMemoryStorage(stored);
      const model = createOnboardingModel(storage);
      expect(model.getSnapshot()).toBeNull();

      await Promise.all([model.restore(), model.restore()]);

      expect(model.getSnapshot()).toBe('route');
      expect(storage.read).toHaveBeenCalledTimes(1);
    },
  );

  it('returns to the account step after reopening the app from route setup', async () => {
    const storage = createMemoryStorage();
    const model = createOnboardingModel(storage);
    const received: (string | null)[] = [];
    const unsubscribe = model.subscribe(() =>
      received.push(model.getSnapshot()),
    );

    await model.advance();
    expect(received).toEqual(['route', 'account']);
    expect(storage.write).toHaveBeenLastCalledWith('account');
    unsubscribe();

    const relaunched = createOnboardingModel(storage);
    await relaunched.restore();
    expect(relaunched.getSnapshot()).toBe('account');
    await model.complete();
    expect(received).toEqual(['route', 'account']);
    await expect(storage.read()).resolves.toBe('complete');
  });

  it('preserves completion when a late route action is queued', async () => {
    const storage = createMemoryStorage();
    const model = createOnboardingModel(storage);

    await Promise.all([
      model.advance(),
      model.complete(),
      model.advance(),
      model.complete(),
    ]);

    expect(model.getSnapshot()).toBe('complete');
    expect(storage.write.mock.calls).toEqual([['account'], ['complete']]);

    const relaunched = createOnboardingModel(storage);
    await relaunched.restore();
    expect(relaunched.getSnapshot()).toBe('complete');
    await relaunched.advance();
    expect(storage.write).toHaveBeenCalledTimes(2);
  });

  it('lets the current session continue when storage is unavailable', async () => {
    const storage = createMemoryStorage();
    storage.read.mockRejectedValue(new Error('Local storage is unavailable'));
    storage.write.mockRejectedValue(new Error('Local storage is unavailable'));
    const model = createOnboardingModel(storage);

    await model.restore();
    expect(model.getSnapshot()).toBe('route');
    await model.advance();
    expect(model.getSnapshot()).toBe('account');
    await model.complete();
    expect(model.getSnapshot()).toBe('complete');
  });
});
