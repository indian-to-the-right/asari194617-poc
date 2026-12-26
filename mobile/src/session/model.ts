import {
  type AccountPublic,
  ApiError,
  type AuthSession,
  type createApi,
  isUnauthorized,
  messageForError,
  type Registration,
  type RegistrationTicket,
} from '../api';

interface SessionState {
  status: 'loading' | 'ready';
  user: AccountPublic | null;
  token: string | null;
  restoreError: string | null;
  logout?: {
    userId?: number;
    status: 'pending' | 'confirmed' | 'unconfirmed' | 'othersConfirmed';
  };
}

interface SessionStorage {
  readToken(): Promise<string | null>;
  writeToken(token: string): Promise<void>;
  removeToken(): Promise<void>;
}

type SessionApi = Pick<
  ReturnType<typeof createApi>,
  | 'requestEmail'
  | 'requestEmailLink'
  | 'verifyEmail'
  | 'register'
  | 'logout'
  | 'logoutOthers'
  | 'getMe'
  | 'deleteMe'
>;

interface Restore {
  controller: AbortController;
  done: Promise<void>;
}

const loading: SessionState = {
  status: 'loading',
  user: null,
  token: null,
  restoreError: null,
};
const storageError = '端末に保存したログイン情報を確認できませんでした。';

export function createSessionModel(
  client: SessionApi,
  storage: SessionStorage,
) {
  const listeners = new Set<() => void>();
  let state = loading;
  let restoring: Restore | null = null;
  let actionPending = false;

  function update(next: SessionState) {
    if (next === state) {
      return;
    }
    state = next;
    for (const listen of listeners) {
      listen();
    }
  }

  function complete(
    session: AuthSession | null,
    restoreError: string | null = null,
    logout?: SessionState['logout'],
  ) {
    update({
      status: 'ready',
      user: session?.user ?? null,
      token: session?.token ?? null,
      restoreError,
      logout,
    });
  }

  async function clearStoredSession() {
    try {
      await storage.removeToken();
      complete(null);
    } catch {
      complete(null, storageError);
    }
  }

  async function retry() {
    if (actionPending) {
      return;
    }

    const previous = restoring;
    if (previous && !previous.controller.signal.aborted) {
      return previous.done;
    }

    const controller = new AbortController();
    const { signal } = controller;
    update(loading);

    const done = (async () => {
      try {
        await previous?.done;
        const token = await storage.readToken();
        if (signal.aborted) {
          return;
        }

        if (!token) {
          complete(null);
          return;
        }

        const user = await client.getMe(token, signal);
        if (!signal.aborted) {
          complete({ token, user });
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        if (isUnauthorized(error)) {
          await clearStoredSession();
        } else {
          complete(null, messageForError(error, storageError));
        }
      }
    })();

    restoring = { controller, done };
    await done;
    if (restoring?.controller === controller) {
      restoring = null;
    }
  }

  function cancelRestore() {
    restoring?.controller.abort();
  }

  async function runAction<T>(
    action: () => Promise<T>,
    interruptRestore = true,
  ) {
    if (actionPending) {
      throw new Error('A session action is in progress.');
    }

    actionPending = true;
    try {
      if (interruptRestore) {
        cancelRestore();
      }
      await restoring?.done;
      if (state.status === 'loading') {
        complete(null);
      }
      return await action();
    } finally {
      actionPending = false;
    }
  }

  async function persistSession(session: AuthSession) {
    try {
      await storage.writeToken(session.token);
    } catch (error) {
      void client.logout(session.token).catch(() => {});
      throw error;
    }
    const previous = state.logout;
    complete(
      session,
      null,
      previous?.userId === session.user.id &&
        (previous.status === 'pending' || previous.status === 'unconfirmed')
        ? previous
        : undefined,
    );
  }

  function startSession(authenticate: () => Promise<AuthSession>) {
    return runAction(async () => {
      await persistSession(await authenticate());
    });
  }

  function requestEmailLink(email: string) {
    if (!state.token) {
      return Promise.reject(new ApiError('http', 401));
    }
    return client.requestEmailLink(email, state.token);
  }

  function verifyEmail(token: string): Promise<RegistrationTicket | null> {
    if (state.status === 'loading') {
      // A deep-link effect may run before the provider's initial restore effect.
      void retry();
    }
    // An invalid link or a registration ticket must not discard a stored session.
    return runAction(async () => {
      const sessionToken = state.token;
      let verification;
      try {
        verification = await client.verifyEmail(token, sessionToken);
      } catch (error) {
        if (sessionToken && isUnauthorized(error)) {
          await clearStoredSession();
        }
        throw error;
      }
      if ('registration_ticket' in verification) {
        return verification;
      }
      await persistSession(verification);
      return null;
    }, false);
  }

  async function confirmLogout(
    token: string,
    pending: NonNullable<SessionState['logout']>,
  ) {
    let confirmed = true;
    try {
      await client.logout(token);
    } catch (error) {
      confirmed = isUnauthorized(error);
    }
    // A delayed response cannot replace a newer logout or affect another rider.
    if (state.logout !== pending) return;
    update({
      ...state,
      logout: {
        userId: pending.userId,
        status: confirmed ? 'confirmed' : 'unconfirmed',
      },
    });
  }

  function signOut() {
    return runAction(async () => {
      const token = state.token ?? (await storage.readToken());
      await storage.removeToken();
      if (!token) {
        complete(null);
        return;
      }
      const pending = { userId: state.user?.id, status: 'pending' } as const;
      complete(null, null, pending);
      void confirmLogout(token, pending);
    });
  }

  function signOutOthers() {
    return runAction(async () => {
      if (!state.token) throw new ApiError('http', 401);
      try {
        await client.logoutOthers(state.token);
      } catch (error) {
        if (isUnauthorized(error)) await clearStoredSession();
        throw error;
      }
      update({ ...state, logout: { status: 'othersConfirmed' } });
    });
  }

  function deleteAccount() {
    return runAction(async () => {
      if (!state.token) {
        return;
      }

      try {
        await client.deleteMe(state.token);
      } catch (error) {
        if (isUnauthorized(error)) {
          await clearStoredSession();
        }
        throw error;
      }

      await clearStoredSession();
    });
  }

  async function invalidate(token: string) {
    if (state.token === token && !actionPending) {
      await runAction(clearStoredSession);
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cancelRestore,
    invalidate,
    requestEmail: (email: string) => client.requestEmail(email),
    requestEmailLink,
    verifyEmail,
    signInWithPasskey: startSession,
    register: (input: Registration) =>
      startSession(() => client.register(input)),
    signOut,
    signOutOthers,
    deleteAccount,
    retry,
  };
}

export type SessionModel = ReturnType<typeof createSessionModel>;
