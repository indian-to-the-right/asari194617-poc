import { describe, expect, it, vi } from 'vitest';

import { ApiError, type EmailVerification, type Registration } from '../api';
import { createSessionModel } from './model';

const user = {
  id: 1,
  username: 'rider',
  display_name: 'ライダー',
  has_email: true,
};
const session = { token: 'fresh-token', user };
const registration = {
  registration_ticket: 'verified-email-ticket',
  username: user.username,
  display_name: user.display_name,
  registration_code: 'code',
};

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
    requestEmail: vi.fn(async (_email: string) => {}),
    requestEmailLink: vi.fn(async (_email: string, _token: string) => {}),
    verifyEmail: vi.fn(
      async (
        _token: string,
        _sessionToken?: string | null,
      ): Promise<EmailVerification> => session,
    ),
    register: vi.fn(async (_input: Registration) => session),
    logout: vi.fn(async (_token: string) => {}),
    logoutOthers: vi.fn(async (_token: string) => {}),
    deleteMe: vi.fn(async (_token: string) => {}),
  };

  return {
    client,
    authenticate: vi.fn(async () => session),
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
    const { authenticate, client, model, storage } = fixture('old-token');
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
    await Promise.all([restoring, model.signInWithPasskey(authenticate)]);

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
    const { authenticate, client, model, storage } = fixture();
    const deferred = Promise.withResolvers<typeof session>();
    client.register.mockReturnValueOnce(deferred.promise);
    const pending = model.register(registration);

    await expect(model.signInWithPasskey(authenticate)).rejects.toThrow(
      'A session action is in progress.',
    );
    await model.retry();
    deferred.resolve(session);
    await pending;

    expect(client.register).toHaveBeenCalledExactlyOnceWith(registration);
    expect(authenticate).not.toHaveBeenCalled();
    expect(storage.readToken).not.toHaveBeenCalled();
    expect(storage.writeToken).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({ token: 'fresh-token', user });
  });

  it('revokes a newly issued token when a secure storage write fails', async () => {
    const { authenticate, client, model, storage } = fixture();
    storage.writeToken.mockRejectedValueOnce(new Error('Storage unavailable'));
    client.logout.mockRejectedValueOnce(new ApiError('network'));

    await expect(model.signInWithPasskey(authenticate)).rejects.toThrow(
      'Storage unavailable',
    );

    expect(client.logout).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({ token: null, user: null });
  });

  it('requests an email link and requires a current session to request account binding', async () => {
    const { client, model } = fixture('stored-token');
    const email = 'rider@example.test';

    await model.requestEmail(email);
    expect(client.requestEmail).toHaveBeenCalledExactlyOnceWith(email);
    await expect(model.requestEmailLink(email)).rejects.toMatchObject({
      status: 401,
    });
    expect(client.requestEmailLink).not.toHaveBeenCalled();

    await model.retry();
    await model.requestEmailLink(email);
    expect(client.requestEmailLink).toHaveBeenCalledExactlyOnceWith(
      email,
      'stored-token',
    );
  });

  it('authenticates via a verified email and stores the new account session', async () => {
    const { client, model, storage } = fixture();

    await expect(model.verifyEmail('guest-link')).resolves.toBeNull();

    expect(client.verifyEmail).toHaveBeenCalledExactlyOnceWith(
      'guest-link',
      null,
    );
    expect(storage.writeToken).toHaveBeenCalledExactlyOnceWith('fresh-token');
    expect(model.getSnapshot()).toMatchObject({ token: 'fresh-token', user });
  });

  it('waits for an active restore to verify an account binding link using the restored bearer', async () => {
    const { client, model } = fixture('legacy-token');
    const deferred = Promise.withResolvers<typeof user>();
    client.getMe.mockReturnValueOnce(deferred.promise);
    const restore = model.retry();
    const verify = model.verifyEmail('legacy-link');

    await vi.waitFor(() => expect(client.getMe).toHaveBeenCalled());
    expect(client.verifyEmail).not.toHaveBeenCalled();
    deferred.resolve({ ...user, has_email: false });

    await restore;
    await expect(verify).resolves.toBeNull();
    expect(client.verifyEmail).toHaveBeenCalledExactlyOnceWith(
      'legacy-link',
      'legacy-token',
    );
    expect(model.getSnapshot()).toMatchObject({ token: 'fresh-token', user });
  });

  it('restores the legacy bearer before a cold-start binding link is verified', async () => {
    const { client, model } = fixture('legacy-token');

    await expect(model.verifyEmail('cold-start-link')).resolves.toBeNull();

    expect(client.verifyEmail).toHaveBeenCalledExactlyOnceWith(
      'cold-start-link',
      'legacy-token',
    );
  });

  it('returns the registration ticket without persisting it or replacing a restored session', async () => {
    const { client, model, storage } = fixture('stored-token');
    const ticket = { registration_ticket: 'register-rider' };
    client.verifyEmail.mockResolvedValueOnce(ticket);

    const restore = model.retry();
    await expect(model.verifyEmail('registration-link')).resolves.toBe(ticket);
    await restore;

    expect(storage.writeToken).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toMatchObject({ token: 'stored-token', user });
  });

  it('preserves a valid session when the email binding link belongs to another user', async () => {
    const { client, model, storage } = fixture('stored-token');
    client.verifyEmail.mockRejectedValueOnce(new ApiError('http', 403));

    const restore = model.retry();
    await expect(model.verifyEmail('wrong-account-link')).rejects.toMatchObject(
      { status: 403 },
    );
    await restore;

    expect(storage.writeToken).not.toHaveBeenCalled();
    expect(storage.removeToken).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toMatchObject({ token: 'stored-token', user });
  });

  it('clears an expired bearer when verifying an email binding link returns 401', async () => {
    const { client, model, storage } = fixture('expired-token');
    client.verifyEmail.mockRejectedValueOnce(new ApiError('http', 401));

    await model.retry();
    await expect(model.verifyEmail('legacy-link')).rejects.toMatchObject({
      status: 401,
    });

    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot().token).toBeNull();
  });

  it('signs out locally without waiting for remote confirmation', async () => {
    const { client, model, storage } = fixture('stored-token');
    const deferred = Promise.withResolvers<void>();
    await model.retry();
    client.logout.mockReturnValueOnce(deferred.promise);
    await model.signOut();

    expect(await storage.readToken()).toBeNull();
    expect(model.getSnapshot()).toMatchObject({
      token: null,
      user: null,
      logout: { status: 'pending' },
    });
    deferred.resolve();
    await deferred.promise;
    expect(model.getSnapshot().logout?.status).toBe('confirmed');
  });

  it('treats an already expired token as logged out', async () => {
    const { client, model } = fixture('stored-token');
    await model.retry();
    client.logout.mockRejectedValueOnce(new ApiError('http', 401));
    await model.signOut();
    expect(model.getSnapshot().logout?.status).toBe('confirmed');
  });

  it('reports failed revocation and recovers using only the new session', async () => {
    const { client, model, storage } = fixture('stored-token');
    await model.retry();
    client.logout.mockRejectedValueOnce(new ApiError('network'));
    await model.signOut();

    expect(storage.removeToken).toHaveBeenCalledTimes(1);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith('stored-token');
    expect(model.getSnapshot()).toMatchObject({
      token: null,
      user: null,
      logout: { status: 'unconfirmed' },
    });
    expect(storage.writeToken).not.toHaveBeenCalled();
    await expect(model.signOutOthers()).rejects.toMatchObject({ status: 401 });
    expect(client.logoutOthers).not.toHaveBeenCalled();

    await model.verifyEmail('new-link');
    expect(model.getSnapshot().logout?.status).toBe('unconfirmed');
    client.logoutOthers.mockRejectedValueOnce(new ApiError('timeout'));
    await expect(model.signOutOthers()).rejects.toMatchObject({
      kind: 'timeout',
    });
    expect(model.getSnapshot().logout?.status).toBe('unconfirmed');
    await model.signOutOthers();
    expect(client.logoutOthers.mock.calls).toEqual([
      ['fresh-token'],
      ['fresh-token'],
    ]);
    expect(await storage.readToken()).toBe('fresh-token');
    expect(model.getSnapshot().logout?.status).toBe('othersConfirmed');
  });

  it('clears an expired current session during recovery', async () => {
    const { client, model, storage } = fixture('expired-token');
    await model.retry();
    client.logoutOthers.mockRejectedValueOnce(new ApiError('http', 401));
    await expect(model.signOutOthers()).rejects.toMatchObject({ status: 401 });
    expect(await storage.readToken()).toBeNull();
    expect(model.getSnapshot().user).toBeNull();
  });

  it('ignores old logout responses after switching accounts', async () => {
    const { client, model } = fixture('stored-token');
    const deferred = Promise.withResolvers<void>();
    await model.retry();
    client.logout.mockReturnValueOnce(deferred.promise);
    await model.signOut();
    client.verifyEmail.mockResolvedValueOnce({
      ...session,
      user: { ...user, id: 2 },
    });
    await model.verifyEmail('different-link');
    deferred.reject(new ApiError('network'));
    await expect(deferred.promise).rejects.toMatchObject({ kind: 'network' });
    expect(model.getSnapshot().logout).toBeUndefined();
    expect(model.getSnapshot().user?.id).toBe(2);
  });

  it('does not override a completed recovery with a late logout failure', async () => {
    const { client, model } = fixture('stored-token');
    const deferred = Promise.withResolvers<void>();
    await model.retry();
    client.logout.mockReturnValueOnce(deferred.promise);
    await model.signOut();
    await model.verifyEmail('new-link');
    await model.signOutOthers();
    deferred.reject(new ApiError('network'));
    await expect(deferred.promise).rejects.toMatchObject({ kind: 'network' });
    expect(model.getSnapshot().logout?.status).toBe('othersConfirmed');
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
    const { authenticate, model, storage } = fixture();
    await model.signInWithPasskey(authenticate);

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
