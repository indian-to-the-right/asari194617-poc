import { Monitor } from 'lucide-react-native';
import { useRef, useState } from 'react';

import { messageForError } from '../../api';
import { useSession } from '../../session';
import { SettingsRow, ThemedText, useTheme } from '../../ui';
import { AuthError } from './AuthPage';
import { ConfirmationDialog } from './ConfirmationDialog';

const endOthers = '他のセッションを終了する';

export function LogoutNotice() {
  const { logout, user } = useSession();
  if (!logout) return null;

  if (logout.status === 'unconfirmed') {
    return (
      <AuthError
        message={
          user
            ? `前回のログアウトをサーバーで確認できませんでした。「ログインとセキュリティ」で「${endOthers}」を選んでください。`
            : `この端末ではログアウトしましたが、サーバーでの完了を確認できませんでした。通信が戻ったら同じアカウントでログインし、「ログインとセキュリティ」で「${endOthers}」を選んでください。`
        }
      />
    );
  }
  if (logout.status === 'confirmed' && user) return null;

  const messages = {
    pending: 'サーバーでログアウトの完了を確認しています。',
    confirmed: 'ログアウトしました。',
    othersConfirmed: '他のセッションを終了しました。',
  };
  return (
    <ThemedText accessibilityLiveRegion="polite" variant="small">
      {messages[logout.status]}
    </ThemedText>
  );
}

export function OtherSessions() {
  const { signOutOthers } = useSession();
  const { colors } = useTheme();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await signOutOthers();
      setConfirming(false);
    } catch (caught) {
      setError(
        messageForError(caught, '他のセッションを終了できませんでした。'),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsRow
        icon={<Monitor color={colors.text} size={18} />}
        label={endOthers}
        onPress={() => {
          setError(null);
          setConfirming(true);
        }}
      />
      {confirming ? (
        <ConfirmationDialog
          title="他のセッションを終了しますか？"
          message="今のログインだけを残します。他の端末やブラウザーと、この端末の以前のログインはすべて無効になります。"
          action="終了する"
          busy={busy}
          error={error}
          onCancel={() => {
            if (!submitting.current) setConfirming(false);
          }}
          onConfirm={() => void confirm()}
        />
      ) : null}
    </>
  );
}
