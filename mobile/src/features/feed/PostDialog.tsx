import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { messageForError } from '@/api';
import { Button, Card, Row, TextField, ThemedText, useTheme } from '@/ui';

export type PostAction =
  | { kind: 'compose' }
  | { kind: 'report'; id: number }
  | { kind: 'delete'; id: number };

const copy = {
  compose: {
    title: '走行記録を書く',
    label: '寄り道や走った感想を書く',
    action: '投稿する',
    error: '投稿できませんでした。',
    maxLength: 1000,
  },
  report: {
    title: '投稿を報告する',
    label: '理由を書く',
    action: '報告を送る',
    error: '報告を送れませんでした。',
    maxLength: 300,
  },
  delete: {
    title: '投稿を削除しますか？',
    label: '',
    action: '削除する',
    error: '削除できませんでした。',
    maxLength: 0,
  },
};

const styles = StyleSheet.create({
  frame: { flex: 1, justifyContent: 'center' },
  scrolling: { flexGrow: 1, justifyContent: 'center' },
  dialog: { alignSelf: 'center', width: '100%', maxWidth: 520 },
  input: { minHeight: 108, textAlignVertical: 'top' },
  actions: { justifyContent: 'flex-end', flexWrap: 'wrap' },
});

export function PostDialog({
  action,
  spotName,
  onClose,
  onSubmit,
}: {
  action: PostAction;
  spotName?: string;
  onClose: () => void;
  onSubmit: (body: string, idempotencyKey?: string) => Promise<void>;
}) {
  const { colors, spacing } = useTheme();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const pending = useRef(false);
  const submission = useRef<{ body: string; key: string } | null>(null);
  const labels = copy[action.kind];
  const hasField = action.kind !== 'delete';

  function close() {
    if (!pending.current) onClose();
  }

  function edit(text: string) {
    if (submission.current?.body !== text.trim()) submission.current = null;
    setValue(text);
  }

  async function submit() {
    const body = value.trim();
    if (pending.current || (hasField && !body)) return;
    pending.current = true;
    setWorking(true);
    setError(null);
    try {
      if (action.kind === 'compose' && !submission.current) {
        submission.current = { body, key: randomUUID() };
      }
      await onSubmit(body, submission.current?.key);
      submission.current = null;
      onClose();
    } catch (failure) {
      setError(messageForError(failure, labels.error));
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  return (
    <Modal animationType="none" onRequestClose={close} transparent visible>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.frame, { backgroundColor: colors.overlay }]}
      >
        <SafeAreaView style={styles.frame}>
          <ScrollView
            bounces={false}
            contentContainerStyle={[styles.scrolling, { padding: spacing.lg }]}
            keyboardShouldPersistTaps="handled"
          >
            <Card
              accessibilityViewIsModal
              style={[styles.dialog, { gap: spacing.lg }]}
            >
              <ThemedText accessibilityRole="header" variant="heading">
                {labels.title}
              </ThemedText>
              {action.kind === 'compose' && spotName ? (
                <ThemedText tone="muted" variant="small">
                  {spotName}に関連付けて投稿します。
                </ThemedText>
              ) : null}
              {action.kind === 'delete' ? (
                <ThemedText>投稿を削除すると元に戻せません。</ThemedText>
              ) : (
                <TextField
                  autoFocus
                  editable={!working}
                  label={labels.label}
                  maxLength={labels.maxLength}
                  multiline
                  onChangeText={edit}
                  style={styles.input}
                  value={value}
                />
              )}
              {error ? (
                <ThemedText
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                  tone="danger"
                >
                  {error}
                </ThemedText>
              ) : null}
              <Row style={styles.actions}>
                <Button
                  label="キャンセルする"
                  disabled={working}
                  onPress={close}
                  variant="ghost"
                />
                <Button
                  label={labels.action}
                  disabled={hasField && !value.trim()}
                  loading={working}
                  onPress={() => void submit()}
                  variant={action.kind === 'delete' ? 'danger' : 'primary'}
                />
              </Row>
            </Card>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
