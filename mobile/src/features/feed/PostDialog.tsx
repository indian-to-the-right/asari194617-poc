import { randomUUID } from 'expo-crypto';
import { Flag, MapPin, X } from 'lucide-react-native';
import { useRef, useState, type PropsWithChildren } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { messageForError } from '@/api';
import {
  Button,
  Card,
  IconButton,
  Row,
  TextField,
  ThemedText,
  useTheme,
} from '@/ui';

import type { Draft, DraftAction } from './draftRecovery';

export type PostAction = DraftAction | { kind: 'delete'; id: number };

const copy = {
  compose: {
    title: '投稿を書く',
    label: '寄り道や走った感想を書く',
    action: '投稿する',
    error: '投稿できませんでした。',
    maxLength: 1000,
  },
  report: {
    title: '投稿を報告する',
    label: '報告する理由を書く',
    action: '報告を送る',
    error: '報告を送れませんでした。',
    maxLength: 300,
  },
  delete: {
    title: '投稿を削除しますか？',
    action: '削除する',
    error: '削除できませんでした。',
  },
};

const styles = StyleSheet.create({
  frame: { flex: 1, justifyContent: 'center' },
  scrolling: { flexGrow: 1, justifyContent: 'center' },
  dialog: { alignSelf: 'center', width: '100%', maxWidth: 520 },
  actions: { justifyContent: 'flex-end', flexWrap: 'wrap' },
  editor: { flex: 1 },
  toolbar: { borderBottomWidth: StyleSheet.hairlineWidth },
  editorWidth: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  editorTitle: { flex: 1 },
  editorInput: {
    minHeight: 156,
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    fontSize: 18,
    lineHeight: 27,
  },
  context: { flex: 1 },
  count: { alignSelf: 'flex-end', fontVariant: ['tabular-nums'] },
});

export function PostDialog({
  action,
  draft,
  onClose,
  onSubmit,
}: {
  action: PostAction;
  draft?: Draft | null;
  onClose: () => void;
  onSubmit: (body: string, idempotencyKey?: string) => Promise<void>;
}) {
  const { colors, isDark, radius, spacing } = useTheme();
  const [value, setValue] = useState(draft?.body ?? '');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const pending = useRef(false);
  const submission = useRef<{ body: string; key: string } | null>(
    draft?.idempotencyKey
      ? { body: draft.body, key: draft.idempotencyKey }
      : null,
  );
  const labels = copy[action.kind];

  function close() {
    if (!pending.current) onClose();
  }

  function edit(text: string) {
    if (submission.current?.body !== text.trim()) submission.current = null;
    setValue(text);
  }

  async function submit() {
    const body = value.trim();
    if (pending.current || (action.kind !== 'delete' && !body)) return;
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

  if (action.kind === 'delete') {
    return (
      <PostDialogFrame onClose={close}>
        <ThemedText accessibilityRole="header" variant="heading">
          {labels.title}
        </ThemedText>
        <ThemedText>投稿を削除すると元に戻せません。</ThemedText>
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
            loading={working}
            onPress={() => void submit()}
            variant="danger"
          />
        </Row>
      </PostDialogFrame>
    );
  }

  const editor = copy[action.kind];
  return (
    <Modal
      animationType="none"
      onRequestClose={close}
      presentationStyle="fullScreen"
      visible
    >
      <SafeAreaProvider
        style={[styles.editor, { backgroundColor: colors.surface }]}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.editor}
        >
          <SafeAreaView accessibilityViewIsModal style={styles.editor}>
            <View style={[styles.toolbar, { borderColor: colors.border }]}>
              <Row
                style={[
                  styles.editorWidth,
                  {
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                  },
                ]}
              >
                <IconButton
                  disabled={working}
                  icon={<X color={colors.text} size={22} />}
                  label={draft ? '下書きを破棄する' : 'キャンセルする'}
                  onPress={close}
                  variant="plain"
                />
                <ThemedText
                  accessibilityRole="header"
                  style={styles.editorTitle}
                  variant="subheading"
                >
                  {editor.title}
                </ThemedText>
                <Button
                  disabled={!value.trim()}
                  label={editor.action}
                  loading={working}
                  onPress={() => void submit()}
                  style={{
                    borderRadius: radius.pill,
                    paddingHorizontal: spacing.md,
                  }}
                />
              </Row>
            </View>
            <ScrollView
              contentContainerStyle={[
                styles.editorWidth,
                { padding: spacing.lg, gap: spacing.md },
              ]}
              contentInsetAdjustmentBehavior="never"
              keyboardDismissMode={
                Platform.OS === 'ios' ? 'interactive' : 'on-drag'
              }
              keyboardShouldPersistTaps="handled"
              style={styles.editor}
            >
              {draft ? (
                <ThemedText
                  accessibilityLiveRegion="polite"
                  tone="muted"
                  variant="small"
                >
                  送信できなかった内容を復元しました。送信先と内容を確認してください。
                </ThemedText>
              ) : null}
              {action.kind === 'report' ? (
                <Row>
                  <Flag aria-hidden color={colors.mutedText} size={17} />
                  <ThemedText
                    style={styles.context}
                    tone="muted"
                    variant="small"
                  >
                    {action.author}さんの投稿を報告します。
                  </ThemedText>
                </Row>
              ) : action.spotName ? (
                <Row>
                  <MapPin aria-hidden color={colors.mutedText} size={17} />
                  <ThemedText
                    style={styles.context}
                    tone="muted"
                    variant="small"
                  >
                    {action.spotName}に関連付けて投稿します。
                  </ThemedText>
                </Row>
              ) : null}
              <TextField
                accessibilityLabel={`${editor.label}（必須）`}
                autoFocus
                editable={!working}
                error={error ?? undefined}
                keyboardAppearance={isDark ? 'dark' : 'light'}
                maxLength={editor.maxLength}
                multiline
                onChangeText={edit}
                placeholder={editor.label}
                style={styles.editorInput}
                value={value}
              />
              <ThemedText
                accessibilityLabel={`${value.length}文字、上限${editor.maxLength}文字`}
                style={styles.count}
                tone="muted"
                variant="caption"
              >
                {value.length} / {editor.maxLength}
              </ThemedText>
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

export function PostDialogFrame({
  onClose,
  children,
}: PropsWithChildren<{ onClose: () => void }>) {
  const { colors, spacing } = useTheme();
  return (
    <Modal animationType="none" onRequestClose={onClose} transparent visible>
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
              {children}
            </Card>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
