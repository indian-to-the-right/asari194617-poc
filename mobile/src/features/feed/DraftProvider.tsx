import { router } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { api } from '../../api';
import { useSession } from '../../session';
import { Button, ThemedText } from '../../ui';
import {
  createDraftRecovery,
  draftForReview,
  type Draft,
} from './draftRecovery';
import { PostDialogFrame } from './PostDialog';

type Recovery = ReturnType<typeof createDraftRecovery>;
const DraftContext = createContext<{
  draft: Draft | null;
  signingIn: boolean;
  send: Recovery['send'];
  discard: Recovery['discard'];
} | null>(null);

export function useDraftRecovery() {
  const context = useContext(DraftContext);
  if (!context) throw new Error('DraftProvider is required.');
  return context;
}

export function DraftProvider({ children }: PropsWithChildren) {
  const { user, status } = useSession();
  const [recovery] = useState(() => createDraftRecovery(api));
  const pending = useSyncExternalStore(
    recovery.subscribe,
    recovery.getSnapshot,
    recovery.getSnapshot,
  );

  useEffect(() => {
    recovery.accountChanged(user?.id);
  }, [recovery, user?.id, pending]);

  return (
    <DraftContext.Provider
      value={{
        draft: draftForReview(pending, user?.id),
        signingIn: !!pending?.signingIn && !user,
        send: recovery.send,
        discard: recovery.discard,
      }}
    >
      {children}
      {pending && !pending.signingIn && status === 'ready' && !user ? (
        <PostDialogFrame onClose={recovery.discard}>
          <ThemedText
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            variant="heading"
          >
            ログインの有効期限が切れたため、送信できませんでした。
          </ThemedText>
          <ThemedText>
            同じアカウントでログインすると、内容を確認して再送できます。アプリを閉じたり、ページを読み込み直したりすると下書きは消えます。
          </ThemedText>
          <Button
            label="もう一度ログインする"
            onPress={() => {
              recovery.beginSignIn();
              router.push('/auth/start');
            }}
          />
          <Button
            label="下書きを破棄する"
            onPress={recovery.discard}
            variant="ghost"
          />
        </PostDialogFrame>
      ) : null}
    </DraftContext.Provider>
  );
}
