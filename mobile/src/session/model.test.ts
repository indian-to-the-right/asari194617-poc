import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api';
import { createSessionModel } from './model';

const user = { id: 1, username: 'rider', display_name: 'ライダー' };
const credentials = { username: user.username, password: 'example-password' };
const session = { token: 'fresh-token', user };

function fixture(savedToken: string | null = null) {
  let stored = savedToken;
  const storage = {
    readToken: vi.fn(async () => stored),
    writeToken: vi.fn(async (token: string) => {
      stored = token;
    }),
    removeToken: vi.fn(async () => {
      stored = null;
    }),
  };
  const client = {
    getMe: vi.fn(async (_token: string, _signal?: AbortSignal) => user),
    login: vi.fn(async (_input: typeof credentials) => session),
    register: vi.fn(
      async (_input: typeof credentials & { display_name: string }) => session,
    ),
    logout: vi.fn(async (_token: string) => {}),
    deleteMe: vi.fn(async (_token: string) => {}),
  };

  return {
    client,
    storage,
    model: createSessionModel(client, storage),
  };
}

describe('session lifecycle', () => {
  it('transitions from loading to guest when the device has no stored token', async () => {
    const { client, model } = fixture();
    const listener = vi.fn();
    const unsubscribe = model.subscribe(listener);
    expect(model.getSnapshot().status).toBe('loading');

    await model.retry();
    expect(model.getSnapshot()).toEqual({
      status: 'ready',
      user: null,
      token: null,
      restoreError: null,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getMe).not.toHaveBeenCalled();

    unsubscribe();
    await model.retry();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent restore attempts and validates the existing token', async () => {
    const { client, model, storage } = fixture('stored-token');

    await Promise.all([model.retry(), model.retry()]);

    expect(client.getMe).toHaveBeenCalledExactlyOnceWith(
      'stored-token',
      expect.any(AbortSignal),
    );
    expect(storage.removeToken).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toMatchObject({
      token: 'stored-token',
      user,
      status: 'ready',
    });
  });

  it('removes an expired token during restore', async () => {
    const { client, model, storage } = fixture('expired-token');
    client.getMe.mockRejectedValueOnce(new ApiError('http', 401));

    await model.retry();

    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot()).toMatchObject({
      token: null,
      user: null,
      restoreError: null,
    });
  });

  it('keeps a stored token across temporary network failures so validation can be retried', async () => {
    const { client, model, storage } = fixture('stored-token');
    client.getMe.mockRejectedValueOnce(new ApiError('network'));

    await model.retry();

    expect(storage.removeToken).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toMatchObject({
      status: 'ready',
      user: null,
      token: null,
      restoreError: '通信できませんでした。接続を確認してください。',
    });

    await model.retry();
    expect(model.getSnapshot()).toMatchObject({
      token: 'stored-token',
      user,
      restoreError: null,
    });
  });

  it('cancels pending restore when signing in and does not apply the old account', async () => {
    const { client, model, storage } = fixture('old-token');
    client.getMe.mockImplementationOnce(
      (_token, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new Error('Request aborted')),
            { once: true },
          );
        }),
    );

    const restoring = model.retry();
    await vi.waitFor(() => expect(client.getMe).toHaveBeenCalledTimes(1));
    await Promise.all([restoring, model.signIn(credentials)]);

    expect(storage.writeToken).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({
      token: 'fresh-token',
      user,
      restoreError: null,
    });
  });

  it('restarts restore after cancellation without publishing the abandoned result', async () => {
    const { client, storage, model } = fixture('old-token');
    const restoring = model.retry();

    model.cancelRestore();
    storage.readToken.mockResolvedValue('new-token');
    await Promise.all([restoring, model.retry()]);

    expect(client.getMe).toHaveBeenCalledExactlyOnceWith(
      'new-token',
      expect.any(AbortSignal),
    );
    expect(model.getSnapshot()).toMatchObject({ token: 'new-token', user });
  });

  it('persists a registered session and refuses overlapping account actions', async () => {
    const { client, model, storage } = fixture();
    const registration = {
      ...credentials,
      display_name: 'ライダー',
      registration_code: 'code',
    };

    const deferred = Promise.withResolvers<typeof session>();
    client.register.mockReturnValueOnce(deferred.promise);
    const pending = model.register(registration);

    await expect(model.signIn(credentials)).rejects.toThrow(
      'A session action is in progress.',
    );
    await model.retry();
    deferred.resolve(session);
    await pending;

    expect(client.register).toHaveBeenCalledExactlyOnceWith(registration);
    expect(client.login).not.toHaveBeenCalled();
    expect(storage.readToken).not.toHaveBeenCalled();
    expect(storage.writeToken).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({ token: 'fresh-token', user });
  });

  it('revokes a newly issued token when a secure storage write fails', async () => {
    const { client, model, storage } = fixture();
    storage.writeToken.mockRejectedValueOnce(new Error('Storage unavailable'));
    client.logout.mockRejectedValueOnce(new ApiError('network'));

    await expect(model.signIn(credentials)).rejects.toThrow(
      'Storage unavailable',
    );

    expect(client.logout).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({ token: null, user: null });
  });

  it('ends the device session even when remote logout cannot be reached', async () => {
    const { client, model, storage } = fixture('stored-token');
    await model.retry();
    client.logout.mockRejectedValueOnce(new ApiError('network'));
    await model.signOut();

    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith('stored-token');
    expect(model.getSnapshot()).toMatchObject({ token: null, user: null });
  });

  it('does not revoke anything when there is no token to sign out', async () => {
    const { client, model } = fixture();

    await model.signOut();

    expect(client.logout).not.toHaveBeenCalled();
    expect(client.deleteMe).not.toHaveBeenCalled();
  });

  it('keeps account state on a failed deletion and clears it when the server confirms', async () => {
    const { client, model, storage } = fixture('stored-token');
    await model.retry();
    client.deleteMe.mockRejectedValueOnce(new ApiError('http', 500));

    await expect(model.deleteAccount()).rejects.toMatchObject({ status: 500 });
    expect(storage.removeToken).not.toHaveBeenCalled();
    expect(model.getSnapshot().token).toBe('stored-token');

    await model.deleteAccount();
    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot()).toMatchObject({ token: null, user: null });
  });

  it('clears an expired session if the delete attempt is unauthorized', async () => {
    const { client, model, storage } = fixture('stored-token');
    await model.retry();
    client.deleteMe.mockRejectedValueOnce(new ApiError('http', 401));

    await expect(model.deleteAccount()).rejects.toMatchObject({ status: 401 });

    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot().token).toBeNull();
  });

  it('ignores expiration events for an old token and reports a storage failure on expiration', async () => {
    const { model, storage } = fixture();
    await model.signIn(credentials);

    await model.invalidate('old-token');
    expect(storage.removeToken).not.toHaveBeenCalled();

    storage.removeToken.mockRejectedValueOnce(new Error('Storage unavailable'));
    await model.invalidate('fresh-token');
    expect(model.getSnapshot()).toMatchObject({
      token: null,
      user: null,
      restoreError: '端末に保存したログイン情報を確認できませんでした。',
    });
  });
});
