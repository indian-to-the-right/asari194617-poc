import { Bookmark, Flag, MapPin, SquarePen } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Button,
  Row,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useTheme,
} from '../../ui';
import { useOnboarding } from './useOnboarding';

type OnboardingScreenProps = {
  onOpenRoutes: () => void | Promise<void>;
  onOpenAccount: () => void | Promise<void>;
  onFinish: () => void | Promise<void>;
};

type Action = 'primary' | 'secondary';

const styles = StyleSheet.create({
  content: { maxWidth: 480, flexGrow: 1 },
  progress: { flex: 1, height: 4 },
  connector: { width: 2, height: 16, marginLeft: 9 },
  rowText: { flexShrink: 1 },
});

export function OnboardingScreen({
  onOpenRoutes,
  onOpenAccount,
  onFinish,
}: OnboardingScreenProps) {
  const { colors, radius, spacing } = useTheme();
  const { step, advance, complete } = useOnboarding();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const actionInProgress = useRef(false);
  const isRoute = step === 'route';

  async function run(action: Action, go: () => void | Promise<void>) {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setPending(action);
    setError('');
    try {
      await go();
    } catch {
      setError('画面を開けませんでした。もう一度お試しください。');
    } finally {
      actionInProgress.current = false;
      setPending(null);
    }
  }

  async function finish() {
    await complete();
    await onFinish();
  }

  async function openRouteEditor() {
    await advance();
    await onOpenRoutes();
  }

  if (step === null) {
    return (
      <Screen contentStyle={styles.content}>
        <State loading title="初回の設定を読み込んでいます" />
      </Screen>
    );
  }

  if (step === 'complete') {
    return (
      <Screen contentStyle={styles.content}>
        <ScreenHeader title="タイムラインへ進む" />
        {error ? (
          <ThemedText accessibilityRole="alert" tone="danger">
            {error}
          </ThemedText>
        ) : null}
        <Button
          label="タイムラインを開く"
          loading={pending !== null}
          onPress={() => void run('primary', onFinish)}
        />
      </Screen>
    );
  }

  return (
    <Screen
      contentStyle={[styles.content, { padding: spacing.xl, gap: spacing.lg }]}
    >
      <Row
        accessibilityLabel={
          isRoute ? '最初のステップです' : '最後のステップです'
        }
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 2, now: isRoute ? 1 : 2 }}
        accessible
        style={{ paddingVertical: spacing.sm }}
      >
        <View
          style={[
            styles.progress,
            { borderRadius: radius.pill, backgroundColor: colors.primary },
          ]}
        />
        <View
          style={[
            styles.progress,
            {
              borderRadius: radius.pill,
              backgroundColor: isRoute ? colors.border : colors.primary,
            },
          ]}
        />
      </Row>
      <ScreenHeader title={isRoute ? 'ルートを登録する' : 'アカウントを作る'} />
      {isRoute ? (
        <>
          <ThemedText tone="muted">
            出発地と目的地を保存すると、次のツーリングでも同じ経路を地図で開けます。
          </ThemedText>
          <View style={{ paddingVertical: spacing.sm }}>
            <Row>
              <MapPin aria-hidden color={colors.primary} size={20} />
              <ThemedText style={styles.rowText} variant="subheading">
                出発地を入力する
              </ThemedText>
            </Row>
            <View
              aria-hidden
              style={[styles.connector, { backgroundColor: colors.border }]}
            />
            <Row>
              <Flag aria-hidden color={colors.primary} size={20} />
              <ThemedText style={styles.rowText} variant="subheading">
                目的地を入力する
              </ThemedText>
            </Row>
          </View>
        </>
      ) : (
        <>
          <ThemedText tone="muted">登録はあとからでもできます。</ThemedText>
          <View style={{ paddingVertical: spacing.sm, gap: spacing.md }}>
            <Row>
              <Bookmark aria-hidden color={colors.primary} size={20} />
              <ThemedText style={styles.rowText} variant="subheading">
                気になった寄り道先を保存する
              </ThemedText>
            </Row>
            <Row>
              <SquarePen aria-hidden color={colors.primary} size={20} />
              <ThemedText style={styles.rowText} variant="subheading">
                走った日の記録を投稿する
              </ThemedText>
            </Row>
          </View>
        </>
      )}
      {error ? (
        <ThemedText accessibilityRole="alert" tone="danger">
          {error}
        </ThemedText>
      ) : null}
      <View style={{ gap: spacing.sm }}>
        <Button
          label={isRoute ? 'ルートを入力する' : 'アカウントを作る'}
          loading={pending === 'primary'}
          disabled={pending === 'secondary'}
          onPress={() =>
            void run('primary', isRoute ? openRouteEditor : onOpenAccount)
          }
        />
        <Button
          label={isRoute ? '今は登録しない' : '今は作らずにタイムラインへ進む'}
          loading={pending === 'secondary'}
          disabled={pending === 'primary'}
          onPress={() => void run('secondary', isRoute ? advance : finish)}
          variant="ghost"
        />
      </View>
    </Screen>
  );
}
