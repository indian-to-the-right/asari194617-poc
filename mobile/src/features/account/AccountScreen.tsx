import {
  CircleHelp,
  KeyRound,
  LogOut,
  Route,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react-native';
import { type Ref, useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, Platform, StyleSheet, View } from 'react-native';

import { api, messageForError } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  Card,
  refreshInstruction,
  Row,
  ScreenHeader,
  SettingsGroup,
  SettingsRow,
  State,
  TextField,
  ThemedText,
  useTheme,
} from '../../ui';
import { useDraftRecovery } from '../feed/DraftProvider';
import { replayInterfaceGuide } from '../onboarding';
import { DraftLoginLink } from './DraftLoginLink';
import { AuthError, AuthPage } from './AuthPage';
import { ConfirmationDialog } from './ConfirmationDialog';
import { passkeyErrorMessage } from './passkeyErrors';
import { PasskeySettings, type PasskeySettingsHandle } from './PasskeySettings';
import { getPasskey, isPasskeySupported } from './passkeys';
import { LogoutNotice } from './SessionControls';

const styles = StyleSheet.create({
  identity: { flex: 1 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountActions: { borderTopWidth: StyleSheet.hairlineWidth },
});

type AccountScreenProps = {
  onOpenRoutes?: () => void;
  onComplete?: () => void;
  onBack?: () => void;
};

type AccountAction = 'logout' | 'delete';

function MigrationHelp() {
  const [error, setError] = useState<string | null>(null);

  async function openGuide() {
    setError(null);
    try {
      await Linking.openURL(`${api.baseUrl}/auth/migration`);
    } catch {
      setError(
        '案内を開けませんでした。TestFlightで「よりみちライド」のフィードバックから「アカウント復旧希望」とお知らせください。',
      );
    }
  }

  return (
    <>
      <Button
        label="旧版からの移行・アカウントの復旧方法"
        onPress={() => void openGuide()}
        variant="ghost"
      />
      <AuthError message={error} />
    </>
  );
}

function EmailForm({
  link = false,
  disabled = false,
}: {
  link?: boolean;
  disabled?: boolean;
}) {
  const { requestEmail, requestEmailLink } = useSession();
  const { signingIn } = useDraftRecovery();
  const { spacing } = useTheme();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function submit() {
    if (submitting.current || disabled) return;
    const address = email.trim();
    setError(null);
    if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setFieldError('メールアドレスを確認してください。');
      return;
    }

    submitting.current = true;
    setBusy(true);
    setFieldError(undefined);
    Keyboard.dismiss();
    try {
      const request = link ? requestEmailLink : requestEmail;
      await request(address);
      setSent(true);
    } catch (caught) {
      setError(
        messageForError(
          caught,
          'メールを送れませんでした。もう一度お試しください。',
        ),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const Container = link ? View : Card;

  return (
    <Container style={{ gap: spacing.md }}>
      {link ? (
        <>
          <ThemedText accessibilityRole="header" variant="subheading">
            メールアドレスを登録する
          </ThemedText>
          <ThemedText>
            以前のパスワードは使えません。ログインの有効期限が切れる前に、この端末でメールのリンクを開いて登録してください。
          </ThemedText>
        </>
      ) : null}
      {sent ? (
        <>
          {!link && signingIn && Platform.OS === 'web' ? (
            <DraftLoginLink />
          ) : (
            <ThemedText accessibilityLiveRegion="polite">
              届いたメールのリンクを開いてください。
            </ThemedText>
          )}
          <ThemedText tone="muted" variant="small">
            {email.trim()}
          </ThemedText>
        </>
      ) : (
        <TextField
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          editable={!disabled && !busy}
          error={fieldError}
          keyboardType="email-address"
          label="メールアドレス"
          maxLength={254}
          onChangeText={(value) => {
            setEmail(value);
            setFieldError(undefined);
            setError(null);
          }}
          onSubmitEditing={() => void submit()}
          returnKeyType="send"
          value={email}
        />
      )}
      {!link && !sent ? (
        <ThemedText tone="muted" variant="small">
          初めての方は、届いたリンクからアカウントを作れます。
        </ThemedText>
      ) : null}
      <AuthError message={error} />
      <Button
        disabled={disabled}
        label={sent ? 'リンクを送り直す' : 'メールでリンクを送る'}
        loading={busy}
        onPress={() => void submit()}
        variant={sent ? 'secondary' : 'primary'}
      />
      {sent ? (
        <Button
          disabled={busy || disabled}
          label="別のメールアドレスを使う"
          onPress={() => {
            setSent(false);
            setError(null);
          }}
          variant="ghost"
        />
      ) : null}
      <MigrationHelp />
    </Container>
  );
}

function SignIn({
  supported,
  onComplete,
}: Pick<AccountScreenProps, 'onComplete'> & { supported: boolean }) {
  const { signInWithPasskey } = useSession();
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signingIn = useRef(false);

  async function signIn() {
    if (signingIn.current) return;
    signingIn.current = true;
    setBusy(true);
    setError(null);
    try {
      await signInWithPasskey(async () => {
        const { challenge_id, options } = await api.getPasskeyLoginOptions();
        const credential = await getPasskey(options);
        return api.verifyPasskeyLogin({ challenge_id, credential });
      });
      onComplete?.();
    } catch (caught) {
      setError(passkeyErrorMessage(caught, 'login'));
    } finally {
      signingIn.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader title="ログインする" />
      <LogoutNotice />
      <EmailForm disabled={busy} />
      {supported ? (
        <>
          <Button
            icon={<KeyRound color={colors.text} size={18} />}
            label="パスキーでログインする"
            loading={busy}
            onPress={() => void signIn()}
            variant="secondary"
          />
          <AuthError message={error} />
        </>
      ) : null}
    </>
  );
}

function SavedRoutesRow({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <SettingsRow
      icon={<Route color={colors.primary} size={20} />}
      label="保存したルート"
      onPress={onPress}
    />
  );
}

function AccountDetails({
  passkeySettingsRef,
  supported,
  onOpenRoutes,
}: Pick<AccountScreenProps, 'onOpenRoutes'> & {
  passkeySettingsRef: Ref<PasskeySettingsHandle>;
  supported: boolean;
}) {
  const { user, token, signOut, deleteAccount } = useSession();
  const { colors, spacing } = useTheme();
  const [security, setSecurity] = useState<'unopened' | 'open' | 'closed'>(
    'unopened',
  );
  const [action, setAction] = useState<AccountAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  const deleting = action === 'delete';
  const securityOpen = security === 'open';

  function toggleSecurity() {
    if (securityOpen) Keyboard.dismiss();
    setSecurity((current) => (current === 'open' ? 'closed' : 'open'));
  }

  async function confirm() {
    if (action === null || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await (deleting ? deleteAccount() : signOut());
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
      <ScreenHeader title="マイページ" />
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
      <SettingsGroup>
        {onOpenRoutes ? <SavedRoutesRow onPress={onOpenRoutes} /> : null}
        <SettingsRow
          detail={
            user.has_email ? undefined : 'メールアドレスを登録してください'
          }
          expanded={securityOpen}
          icon={<ShieldCheck color={colors.primary} size={20} />}
          label="ログインとセキュリティ"
          onPress={toggleSecurity}
          panel={
            security !== 'unopened' ? (
              <>
                {!user.has_email ? (
                  <EmailForm link />
                ) : token ? (
                  <PasskeySettings
                    ref={passkeySettingsRef}
                    supported={supported}
                    token={token}
                    visible={securityOpen}
                  />
                ) : null}
                <View
                  style={[
                    styles.accountActions,
                    { borderColor: colors.border },
                  ]}
                >
                  <SettingsRow
                    icon={<LogOut color={colors.text} size={18} />}
                    label="ログアウトする"
                    onPress={() => setAction('logout')}
                  />
                  <SettingsRow
                    icon={<Trash2 color={colors.danger} size={18} />}
                    label="アカウントを削除する"
                    onPress={() => setAction('delete')}
                  />
                </View>
              </>
            ) : null
          }
        />
      </SettingsGroup>
      <LogoutNotice />
      {action ? (
        <ConfirmationDialog
          action={deleting ? '削除する' : 'ログアウトする'}
          busy={busy}
          destructive={deleting}
          error={error}
          message={
            deleting
              ? '投稿や保存したスポットも削除されます。削除した内容は復元できません。'
              : user.has_email
                ? undefined
                : 'メールアドレスが未登録です。今ログアウトすると、この端末から再ログインできません。先にメールアドレスを登録してください。'
          }
          onCancel={cancel}
          onConfirm={() => void confirm()}
          title={
            deleting ? 'アカウントを削除しますか？' : 'ログアウトしますか？'
          }
        />
      ) : null}
    </>
  );
}

export function AccountScreen({
  onOpenRoutes,
  onComplete,
  onBack,
}: AccountScreenProps = {}) {
  const { restoreError, retry, status, user } = useSession();
  const { colors } = useTheme();
  const [supported, setSupported] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshPending = useRef(false);
  const passkeySettingsRef = useRef<PasskeySettingsHandle>(null);
  useEffect(() => {
    let active = true;
    void isPasskeySupported().then((available) => {
      if (active) setSupported(available);
    });
    return () => {
      active = false;
    };
  }, []);

  async function refresh() {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshing(true);
    try {
      if (restoreError) await retry();
      else await passkeySettingsRef.current?.refresh();
    } finally {
      refreshPending.current = false;
      setRefreshing(false);
    }
  }

  return (
    <AuthPage
      tab={!onBack}
      onRefresh={
        restoreError || user?.has_email ? () => void refresh() : undefined
      }
      refreshing={refreshing}
    >
      {status === 'loading' ? (
        <State loading title="ログイン状態を確認しています" />
      ) : restoreError ? (
        <State
          message={`${restoreError} ${refreshInstruction()}`}
          title="ログイン状態を確認できませんでした"
        />
      ) : user ? (
        <AccountDetails
          key={user.id}
          onOpenRoutes={onOpenRoutes}
          passkeySettingsRef={passkeySettingsRef}
          supported={supported}
        />
      ) : (
        <SignIn onComplete={onComplete} supported={supported} />
      )}
      {!user && onOpenRoutes ? (
        <SettingsGroup>
          <SavedRoutesRow onPress={onOpenRoutes} />
        </SettingsGroup>
      ) : null}
      {!onBack && onOpenRoutes && status === 'ready' && !restoreError ? (
        <Button
          icon={<CircleHelp color={colors.mutedText} size={18} />}
          label="使い方を見る"
          onPress={() => void replayInterfaceGuide()}
          variant="ghost"
        />
      ) : null}
      {onBack ? <Button label="戻る" onPress={onBack} variant="ghost" /> : null}
    </AuthPage>
  );
}
