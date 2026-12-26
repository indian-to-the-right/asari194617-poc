import { LogOut, Trash2, UserRound } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  View,
} from 'react-native';

import { ApiError, messageForError } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  Card,
  Row,
  Screen,
  ScreenHeader,
  State,
  TextField,
  ThemedText,
  useTheme,
} from '../../ui';

const edges = ['top', 'left', 'right'] as const;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { maxWidth: 480 },
  identity: { flex: 1 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modal: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  panel: { width: '100%', maxWidth: 440 },
  actions: { flexWrap: 'wrap', justifyContent: 'flex-end' },
});

type Credentials = {
  username: string;
  password: string;
  displayName: string;
  invite: string;
};

type AccountAction = 'logout' | 'delete';

const emptyCredentials: Credentials = {
  username: '',
  password: '',
  displayName: '',
  invite: '',
};

function validateCredentials(fields: Credentials, registering: boolean) {
  const errors: Partial<Record<keyof Credentials, string>> = {};
  const passwordLength = Array.from(fields.password).length;
  const username = fields.username.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username)) {
    errors.username =
      '半角の英数字で始め、3〜32文字の英数字・「_」「-」を入力してください。';
  }
  if (passwordLength < (registering ? 8 : 1) || passwordLength > 128) {
    errors.password = registering
      ? '8〜128文字で入力してください。'
      : 'パスワードを128文字以内で入力してください。';
  }
  if (registering) {
    const displayNameLength = Array.from(fields.displayName.trim()).length;
    if (displayNameLength < 1 || displayNameLength > 50) {
      errors.displayName = '表示名を1〜50文字で入力してください。';
    }
    if (Array.from(fields.invite).length > 128) {
      errors.invite = '招待コードを128文字以内で入力してください。';
    }
  }
  return errors;
}

function AuthForm() {
  const { register, signIn } = useSession();
  const { spacing } = useTheme();
  const [registering, setRegistering] = useState(false);
  const [fields, setFields] = useState(emptyCredentials);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  const fieldErrors = submitted ? validateCredentials(fields, registering) : {};
  const action = registering ? 'アカウントを作る' : 'ログインする';

  function change(field: keyof Credentials, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    setError(null);
  }

  function switchMode() {
    setRegistering((value) => !value);
    setFields((current) => ({
      ...emptyCredentials,
      username: current.username,
    }));
    setSubmitted(false);
    setError(null);
  }

  async function submit() {
    if (submitting.current) return;
    setSubmitted(true);
    setError(null);
    if (Object.keys(validateCredentials(fields, registering)).length) return;

    submitting.current = true;
    setBusy(true);
    Keyboard.dismiss();
    const username = fields.username.trim().toLowerCase();
    try {
      if (registering) {
        await register({
          username,
          password: fields.password,
          display_name: fields.displayName.trim(),
          registration_code: fields.invite || undefined,
        });
      } else {
        await signIn({ username, password: fields.password });
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401 && !registering) {
        setError('ユーザー名またはパスワードを確認してください。');
      } else if (
        caught instanceof ApiError &&
        caught.status === 403 &&
        registering
      ) {
        setError('招待コードを確認して入力してください。');
      } else if (
        caught instanceof ApiError &&
        caught.status === 409 &&
        registering
      ) {
        setError(
          'このユーザー名はすでに使われています。別の名前を入力してください。',
        );
      } else {
        setError(
          messageForError(
            caught,
            registering
              ? 'アカウントを作れませんでした。'
              : 'ログインできませんでした。',
          ),
        );
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader title={action} />
      <Card style={{ gap: spacing.md }}>
        <TextField
          autoCapitalize="none"
          autoComplete="username"
          autoCorrect={false}
          editable={!busy}
          error={fieldErrors.username}
          label="ユーザー名を入力する"
          onChangeText={(value) => change('username', value)}
          value={fields.username}
        />
        {registering ? (
          <TextField
            autoComplete="nickname"
            editable={!busy}
            error={fieldErrors.displayName}
            label="表示名を入力する"
            onChangeText={(value) => change('displayName', value)}
            value={fields.displayName}
          />
        ) : null}
        <TextField
          autoCapitalize="none"
          autoComplete={registering ? 'new-password' : 'current-password'}
          autoCorrect={false}
          editable={!busy}
          error={fieldErrors.password}
          label="パスワードを入力する"
          onChangeText={(value) => change('password', value)}
          onSubmitEditing={registering ? undefined : () => void submit()}
          returnKeyType={registering ? 'done' : 'go'}
          secureTextEntry
          value={fields.password}
        />
        {registering ? (
          <TextField
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            editable={!busy}
            error={fieldErrors.invite}
            label="招待コードがあれば入力する"
            onChangeText={(value) => change('invite', value)}
            onSubmitEditing={() => void submit()}
            returnKeyType="go"
            secureTextEntry
            value={fields.invite}
          />
        ) : null}
        {error ? (
          <ThemedText
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            tone="danger"
            variant="small"
          >
            {error}
          </ThemedText>
        ) : null}
        <Button label={action} loading={busy} onPress={() => void submit()} />
      </Card>
      <Button
        disabled={busy}
        label={registering ? 'ログインに戻る' : 'アカウントを作る'}
        onPress={switchMode}
        variant="ghost"
      />
    </>
  );
}

function AccountDetails() {
  const { user, signOut, deleteAccount } = useSession();
  const { colors, spacing } = useTheme();
  const [action, setAction] = useState<AccountAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  const deleting = action === 'delete';

  async function confirm() {
    if (action === null || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === 'delete') {
        await deleteAccount();
      } else {
        await signOut();
      }
      setAction(null);
    } catch (caught) {
      setError(
        messageForError(
          caught,
          deleting
            ? 'アカウントを削除できませんでした。'
            : 'ログアウトできませんでした。',
        ),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function cancel() {
    if (submitting.current) return;
    setError(null);
    setAction(null);
  }

  if (!user) return null;

  return (
    <>
      <ScreenHeader title="アカウントを管理する" />
      <Card>
        <Row style={{ gap: spacing.md }}>
          <View
            accessibilityElementsHidden
            style={[styles.avatar, { backgroundColor: colors.primarySubtle }]}
          >
            <UserRound color={colors.primary} size={25} />
          </View>
          <View style={styles.identity}>
            <ThemedText accessibilityRole="header" variant="subheading">
              {user.display_name}
            </ThemedText>
            <ThemedText tone="muted" variant="small">
              @{user.username}
            </ThemedText>
          </View>
        </Row>
      </Card>
      <Button
        icon={<LogOut color={colors.text} size={18} />}
        label="ログアウトする"
        onPress={() => setAction('logout')}
        variant="secondary"
      />
      <Button
        icon={<Trash2 color={colors.danger} size={18} />}
        label="アカウントを削除する"
        onPress={() => setAction('delete')}
        variant="danger"
      />
      <Modal
        animationType="none"
        onRequestClose={cancel}
        transparent
        visible={action !== null}
      >
        <View
          style={[
            styles.modal,
            { backgroundColor: colors.overlay, padding: spacing.lg },
          ]}
        >
          <Card
            accessibilityViewIsModal
            style={[styles.panel, { gap: spacing.md }]}
          >
            <ThemedText accessibilityRole="header" variant="heading">
              {deleting ? 'アカウントを削除しますか？' : 'ログアウトしますか？'}
            </ThemedText>
            {deleting ? (
              <ThemedText tone="muted">
                投稿や保存したスポットも削除されます。削除した内容は復元できません。
              </ThemedText>
            ) : null}
            {error ? (
              <ThemedText
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                tone="danger"
                variant="small"
              >
                {error}
              </ThemedText>
            ) : null}
            <Row style={styles.actions}>
              <Button
                disabled={busy}
                label="戻る"
                onPress={cancel}
                variant="secondary"
              />
              <Button
                label={deleting ? '削除する' : 'ログアウトする'}
                loading={busy}
                onPress={() => void confirm()}
                variant={deleting ? 'danger' : 'primary'}
              />
            </Row>
          </Card>
        </View>
      </Modal>
    </>
  );
}

export function AccountScreen() {
  const { restoreError, retry, status, user } = useSession();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <Screen contentStyle={styles.content} edges={edges}>
        {status === 'loading' ? (
          <State loading title="ログイン状態を確認しています" />
        ) : restoreError ? (
          <State
            actionLabel="再試行する"
            message={restoreError}
            onAction={() => void retry()}
            title="ログイン状態を確認できませんでした"
          />
        ) : user ? (
          <AccountDetails />
        ) : (
          <AuthForm />
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}
