import { useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { ApiError, messageForError, type RegistrationTicket } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  Card,
  ScreenHeader,
  State,
  TextField,
  ThemedText,
  useTheme,
} from '../../ui';
import { AuthError, AuthPage } from './AuthPage';

type RegisterProfileScreenProps = {
  registrationTicket: RegistrationTicket;
  onComplete: () => void;
  onBack: () => void;
};

type FieldErrors = Partial<
  Record<'username' | 'displayName' | 'invite', string>
>;

export function RegisterProfileScreen({
  registrationTicket,
  onComplete,
  onBack,
}: RegisterProfileScreenProps) {
  const { register } = useSession();
  const { spacing } = useTheme();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invite, setInvite] = useState('');
  const [inviteRejected, setInviteRejected] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const inviteRequired =
    registrationTicket.registration_code_required === true || inviteRejected;
  const showInvite =
    registrationTicket.registration_code_required !== false || inviteRequired;

  async function submit() {
    if (submitting.current || expired) return;
    const normalizedUsername = username.trim().toLowerCase();
    const normalizedDisplayName = displayName.trim();
    const errors: FieldErrors = {};
    if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(normalizedUsername)) {
      errors.username =
        '半角の英数字で始め、3〜32文字の英数字・「_」「-」を入力してください。';
    }
    if (
      !normalizedDisplayName ||
      Array.from(normalizedDisplayName).length > 50
    ) {
      errors.displayName = '表示名を1〜50文字で入力してください。';
    }
    if (inviteRequired && !invite.trim()) {
      errors.invite = '招待担当者から案内されたコードを入力してください。';
    } else if (showInvite && Array.from(invite).length > 128) {
      errors.invite = '招待コードを128文字以内で入力してください。';
    }
    setFieldErrors(errors);
    setError(null);
    if (Object.keys(errors).length) return;

    submitting.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      await register({
        registration_ticket: registrationTicket.registration_ticket,
        username: normalizedUsername,
        display_name: normalizedDisplayName,
        registration_code: showInvite && invite ? invite : undefined,
      });
      onComplete();
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        (caught.status === 400 ||
          caught.status === 401 ||
          caught.status === 410)
      ) {
        setExpired(true);
      } else if (caught instanceof ApiError && caught.status === 403) {
        setInviteRejected(true);
        setFieldErrors({
          invite: 'コードを使えませんでした。招待担当者に確認してください。',
        });
      } else if (caught instanceof ApiError && caught.status === 409) {
        setError(
          'メールアドレスかユーザー名がすでに使われています。ユーザー名を変えるか、メールでログインしてください。',
        );
      } else {
        setError(messageForError(caught, 'アカウントを作れませんでした。'));
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function clearError(field: keyof FieldErrors) {
    setFieldErrors((previous) => ({ ...previous, [field]: undefined }));
    setError(null);
  }

  return (
    <AuthPage>
      {expired ? (
        <State
          actionLabel="戻る"
          message="メールアドレスを入力して、新しいリンクを送ってください。"
          onAction={onBack}
          title="プロフィールを登録できません"
        />
      ) : (
        <>
          <ScreenHeader title="アカウントを作る" />
          <Card style={{ gap: spacing.md }}>
            {inviteRequired ? (
              <ThemedText>
                登録には招待コードが必要です。持っていない場合は、招待担当者に確認してください。
              </ThemedText>
            ) : null}
            <TextField
              autoCapitalize="none"
              autoComplete="username"
              autoCorrect={false}
              editable={!busy}
              error={fieldErrors.username}
              label="ユーザー名を入力する"
              maxLength={32}
              onChangeText={(value) => {
                setUsername(value);
                clearError('username');
              }}
              value={username}
            />
            <TextField
              autoComplete="nickname"
              editable={!busy}
              error={fieldErrors.displayName}
              label="表示名を入力する"
              maxLength={100}
              onChangeText={(value) => {
                setDisplayName(value);
                clearError('displayName');
              }}
              value={displayName}
            />
            {showInvite ? (
              <TextField
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect={false}
                editable={!busy}
                error={fieldErrors.invite}
                label="案内された招待コードを入力する"
                maxLength={256}
                onChangeText={(value) => {
                  setInvite(value);
                  clearError('invite');
                }}
                onSubmitEditing={() => void submit()}
                returnKeyType="go"
                secureTextEntry
                value={invite}
              />
            ) : null}
            <AuthError message={error} />
            <Button
              label="アカウントを作る"
              loading={busy}
              onPress={() => void submit()}
            />
          </Card>
          <Button
            disabled={busy}
            label="戻る"
            onPress={onBack}
            variant="ghost"
          />
        </>
      )}
    </AuthPage>
  );
}
