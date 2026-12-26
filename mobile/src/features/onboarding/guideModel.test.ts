import { describe, expect, it, vi } from 'vitest';

import { createInterfaceGuideModel } from './guideModel';

function createStorage(initial: string | null = null) {
  let value = initial;
  return {
    read: vi.fn(async () => value),
    write: vi.fn(async (next: string) => {
      value = next;
    }),
  };
}

describe('first-use guide progress', () => {
  it('does not interrupt an existing user before onboarding prepares a guide', async () => {
    const storage = createStorage();
    const model = createInterfaceGuideModel(storage);
    const listener = vi.fn();
    const unsubscribe = model.subscribe(listener);

    expect(model.getSnapshot()).toBe('loading');
    await Promise.all([model.restore(), model.restore()]);
    expect(model.getSnapshot()).toBe('idle');
    expect(storage.read).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();

    await model.replay();
    expect(model.getSnapshot()).toBe('replaying');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('remembers a pending guide across a restart before it is shown', async () => {
    const storage = createStorage();
    const model = createInterfaceGuideModel(storage);

    await Promise.all([model.prepare(), model.prepare()]);
    expect(model.getSnapshot()).toBe('pending');
    expect(storage.write.mock.calls).toEqual([['pending']]);

    const relaunched = createInterfaceGuideModel(storage);
    await relaunched.restore();
    expect(relaunched.getSnapshot()).toBe('pending');
    await relaunched.finish();
    expect(relaunched.getSnapshot()).toBe('complete');
  });

  it('keeps completion across launches and supports manual replay', async () => {
    const storage = createStorage('complete');
    const model = createInterfaceGuideModel(storage);

    await model.prepare();
    expect(model.getSnapshot()).toBe('complete');
    expect(storage.write).not.toHaveBeenCalled();
    await model.replay();
    expect(model.getSnapshot()).toBe('replaying');
    await model.finish();
    const relaunched = createInterfaceGuideModel(storage);
    await relaunched.restore();
    expect(relaunched.getSnapshot()).toBe('complete');
  });

  it('supports finishing even when local storage is unavailable', async () => {
    const storage = createStorage();
    storage.read.mockRejectedValue(new Error('Local storage is unavailable'));
    storage.write.mockRejectedValue(new Error('Local storage is unavailable'));
    const model = createInterfaceGuideModel(storage);

    await model.prepare();
    expect(model.getSnapshot()).toBe('pending');
    await model.finish();
    expect(model.getSnapshot()).toBe('complete');
  });
});
