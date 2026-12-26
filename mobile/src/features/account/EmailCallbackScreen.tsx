import { useEffect, useRef, useState } from 'react';

import { ApiError, messageForError, type RegistrationTicket } from '../../api';
import { useSession } from '../../session';
import { State } from '../../ui';
import { AuthPage } from './AuthPage';

type EmailCallbackScreenProps = {
  token: string | undefined;
  onSignedIn: () => void;
  onRegister: (registrationTicket: RegistrationTicket) => void;
  onBack?: () => void;
};

type Verification = {
  token: string;
  result: Promise<RegistrationTicket | null>;
  delivered: boolean;
};

export function EmailCallbackScreen({
  token,
  onSignedIn,
  onRegister,
  onBack,
}: EmailCallbackScreenProps) {
  const { status, verifyEmail } = useSession();
  const attempt = useRef<Verification | null>(null);
  const [failure, setFailure] = useState<{
    token: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!token || status === 'loading') return;
    let active = true;
    if (attempt.current?.token !== token) {
      attempt.current = { token, result: verifyEmail(token), delivered: false };
    }
    const verification = attempt.current;
    void verification.result
      .then((next) => {
        if (!active || verification.delivered) return;
        verification.delivered = true;
        if (next) onRegister(next);
        else onSignedIn();
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const code = caught instanceof ApiError ? caught.status : null;
        let message: string;
        if (code === 401 || code === 403) {
          message =
            'メールアドレスの登録を始めたアカウントでログインして、このリンクを開いてください。';
        } else if (
          code === 400 ||
          code === 404 ||
          code === 410 ||
          code === 422
        ) {
          message =
            'このリンクは使えません。メールアドレスを入力して、新しいリンクを送ってください。';
        } else {
          message = messageForError(
            caught,
            'ログインリンクを確認できませんでした。新しいリンクを送ってください。',
          );
        }
        setFailure({ token, message });
      });
    return () => {
      active = false;
    };
  }, [onRegister, onSignedIn, status, token, verifyEmail]);

  const message = !token
    ? 'メールに書かれたリンクを開くか、新しいリンクを送ってください。'
    : failure?.token === token
      ? failure.message
      : null;

  return (
    <AuthPage>
      {message ? (
        <State
          actionLabel="アカウント画面へ戻る"
          message={message}
          onAction={onBack}
          title="ログインリンクを開けませんでした"
        />
      ) : (
        <State loading title="メールのリンクを確認しています" />
      )}
    </AuthPage>
  );
}
