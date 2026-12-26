import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { api, subscribeUnauthorized } from '../api';
import { createSessionModel, type SessionModel } from './model';
import * as storage from './storage';

const SessionContext = createContext<SessionModel | null>(null);

export function SessionProvider({ children }: PropsWithChildren) {
  const [model] = useState(() => createSessionModel(api, storage));

  useEffect(() => {
    const unsubscribe = subscribeUnauthorized(model.invalidate);
    void model.retry();
    return () => {
      unsubscribe();
      model.cancelRestore();
    };
  }, [model]);

  return (
    <SessionContext.Provider value={model}>{children}</SessionContext.Provider>
  );
}

export function useSession() {
  const model = useContext(SessionContext);
  if (!model) {
    throw new Error('SessionProvider is required.');
  }

  const state = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  return {
    ...state,
    requestEmail: model.requestEmail,
    requestEmailLink: model.requestEmailLink,
    verifyEmail: model.verifyEmail,
    signInWithPasskey: model.signInWithPasskey,
    register: model.register,
    signOut: model.signOut,
    signOutOthers: model.signOutOthers,
    deleteAccount: model.deleteAccount,
    retry: model.retry,
  };
}
