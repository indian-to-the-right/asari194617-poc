import {
  type AuthSession,
  type createApi,
  type Credentials,
  isUnauthorized,
  messageForError,
  type Registration,
  type User,
} from '../api';

interface SessionState {
  status: 'loading' | 'ready';
  user: User | null;
  token: string | null;
  restoreError: string | null;
}

interface SessionStorage {
  readToken(): Promise<string | null>;
  writeToken(token: string): Promise<void>;
  removeToken(): Promise<void>;
}

type SessionApi = Pick<
  ReturnType<typeof createApi>,
  'login' | 'register' | 'logout' | 'getMe' | 'deleteMe'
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
  ) {
    update({
      status: 'ready',
      user: session?.user ?? null,
      token: session?.token ?? null,
      restoreError,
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

  async function runAction(action: () => Promise<void>) {
    if (actionPending) {
      throw new Error('A session action is in progress.');
    }

    actionPending = true;
    try {
      cancelRestore();
      await restoring?.done;
      if (state.status === 'loading') {
        complete(null);
      }
      await action();
    } finally {
      actionPending = false;
    }
  }

  function startSession(authenticate: () => Promise<AuthSession>) {
    return runAction(async () => {
      const session = await authenticate();
      try {
        await storage.writeToken(session.token);
      } catch (error) {
        void client.logout(session.token).catch(() => {});
        throw error;
      }
      complete(session);
    });
  }

  function signOut() {
    return runAction(async () => {
      const token = state.token ?? (await storage.readToken());
      await storage.removeToken();
      complete(null);

      if (token) {
        // The local logout still works when the server cannot be reached.
        void client.logout(token).catch(() => {});
      }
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
    signIn: (input: Credentials) => startSession(() => client.login(input)),
    register: (input: Registration) =>
      startSession(() => client.register(input)),
    signOut,
    deleteAccount,
    retry,
  };
}

export type SessionModel = ReturnType<typeof createSessionModel>;
