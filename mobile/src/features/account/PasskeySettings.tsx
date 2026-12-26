import { useFocusEffect } from 'expo-router';
import { KeyRound, Trash2 } from 'lucide-react-native';
import {
  type Ref,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { View } from 'react-native';

import { api, ApiError, messageForError, type Passkey } from '../../api';
import {
  Button,
  IconButton,
  refreshInstruction,
  Row,
  ThemedText,
  useTheme,
} from '../../ui';
import { AuthError } from './AuthPage';
import { ConfirmationDialog } from './ConfirmationDialog';
import { passkeyErrorMessage } from './passkeyErrors';
import { createPasskey } from './passkeys';

export type PasskeySettingsHandle = { refresh: () => Promise<void> };

export function PasskeySettings({
  ref,
  token,
  supported,
  visible,
}: {
  ref?: Ref<PasskeySettingsHandle>;
  token: string;
  supported: boolean;
  visible: boolean;
}) {
  const { colors, spacing } = useTheme();
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [action, setAction] = useState<'create' | 'delete' | null>(null);
  const [selection, setSelection] = useState<Passkey | null>(null);
  const currentAction = useRef(false);
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError(null);
    try {
      const registered = await api.listPasskeys(token);
      if (sequence === loadSequence.current) setKeys(registered);
    } catch (caught) {
      if (sequence === loadSequence.current) {
        setLoadError(
          messageForError(caught, '登録したパスキーを確認できませんでした。'),
        );
      }
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [token]);

  const refresh = useCallback(async () => {
    if (visible && !currentAction.current) await load();
  }, [load, visible]);
  useImperativeHandle(ref, () => ({ refresh }), [refresh]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        loadSequence.current += 1;
      };
    }, [refresh]),
  );

  async function addKey() {
    if (currentAction.current) return;
    currentAction.current = true;
    setAction('create');
    setActionError(null);
    try {
      const { challenge_id, options } =
        await api.getPasskeyRegistrationOptions(token);
      const credential = await createPasskey(options);
      await api.verifyPasskeyRegistration({ challenge_id, credential }, token);
      await load();
    } catch (caught) {
      setActionError(passkeyErrorMessage(caught, 'create'));
    } finally {
      currentAction.current = false;
      setAction(null);
    }
  }

  async function deleteKey() {
    if (!selection || currentAction.current) return;
    currentAction.current = true;
    setAction('delete');
    setActionError(null);
    try {
      await api.deletePasskey(selection.id, token).catch((caught: unknown) => {
        if (!(caught instanceof ApiError && caught.status === 404))
          throw caught;
      });
      setKeys(
        (previous) =>
          previous?.filter((item) => item.id !== selection.id) ?? null,
      );
      setSelection(null);
    } catch (caught) {
      setActionError(
        messageForError(caught, 'パスキーを削除できませんでした。'),
      );
    } finally {
      currentAction.current = false;
      setAction(null);
    }
  }

  function closeConfirmation() {
    if (currentAction.current) return;
    setSelection(null);
    setActionError(null);
  }

  if (!supported && !keys?.length && !loadError) return null;

  return (
    <View style={{ gap: spacing.md }}>
      <ThemedText accessibilityRole="header" variant="subheading">
        パスキーを管理する
      </ThemedText>
      {loading ? (
        <ThemedText tone="muted" variant="small">
          パスキーを確認しています
        </ThemedText>
      ) : null}
      {loadError ? (
        <AuthError message={`${loadError} ${refreshInstruction()}`} />
      ) : null}
      {keys?.map((key) => (
        <Row
          key={key.id}
          style={{ justifyContent: 'space-between', gap: spacing.md }}
        >
          <View style={{ flex: 1 }}>
            <ThemedText>{key.name ?? 'パスキー'}</ThemedText>
            <ThemedText tone="muted" variant="small">
              {new Date(key.created_at).toLocaleDateString('ja-JP')}
              に追加しました
            </ThemedText>
          </View>
          <IconButton
            disabled={action !== null || loading}
            icon={<Trash2 color={colors.danger} size={18} />}
            label={`${key.name ?? 'パスキー'}を削除する`}
            onPress={() => {
              setActionError(null);
              setSelection(key);
            }}
          />
        </Row>
      ))}
      {!selection ? <AuthError message={actionError} /> : null}
      {supported ? (
        <Button
          disabled={action === 'delete' || (loading && action !== 'create')}
          icon={<KeyRound color={colors.text} size={18} />}
          label="パスキーを追加する"
          loading={action === 'create'}
          onPress={() => void addKey()}
          variant="secondary"
        />
      ) : null}
      {selection ? (
        <ConfirmationDialog
          action="削除する"
          busy={action === 'delete'}
          destructive
          error={actionError}
          message="このパスキーではログインできなくなります。メールでのログインは引き続き使えます。"
          onCancel={closeConfirmation}
          onConfirm={() => void deleteKey()}
          title="パスキーを削除しますか？"
        />
      ) : null}
    </View>
  );
}
