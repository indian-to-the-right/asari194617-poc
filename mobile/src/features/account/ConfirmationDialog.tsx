import { Modal, StyleSheet, View } from 'react-native';

import { Button, Card, Row, ThemedText, useTheme } from '../../ui';
import { AuthError } from './AuthPage';

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  panel: { width: '100%', maxWidth: 440 },
  actions: { flexWrap: 'wrap', justifyContent: 'flex-end' },
});

type ConfirmationDialogProps = {
  title: string;
  message?: string;
  action: string;
  destructive?: boolean;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmationDialog({
  title,
  message,
  action,
  destructive,
  busy,
  error,
  onCancel,
  onConfirm,
}: ConfirmationDialogProps) {
  const { colors, spacing } = useTheme();
  return (
    <Modal animationType="none" onRequestClose={onCancel} transparent visible>
      <View
        style={[
          styles.overlay,
          { backgroundColor: colors.overlay, padding: spacing.lg },
        ]}
      >
        <Card
          accessibilityViewIsModal
          style={[styles.panel, { gap: spacing.md }]}
        >
          <ThemedText accessibilityRole="header" variant="heading">
            {title}
          </ThemedText>
          {message ? <ThemedText tone="muted">{message}</ThemedText> : null}
          <AuthError message={error} />
          <Row style={styles.actions}>
            <Button
              disabled={busy}
              label="戻る"
              onPress={onCancel}
              variant="secondary"
            />
            <Button
              label={action}
              loading={busy}
              onPress={onConfirm}
              variant={destructive ? 'danger' : 'primary'}
            />
          </Row>
        </Card>
      </View>
    </Modal>
  );
}
