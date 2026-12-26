import {
  ArrowLeft,
  Circle,
  ExternalLink,
  MapPin,
  Pencil,
  Plus,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, StyleSheet, View } from 'react-native';

import {
  Button,
  Card,
  IconButton,
  refreshInstruction,
  Row,
  Screen,
  ScreenHeader,
  State,
  TextField,
  ThemedText,
  useTheme,
} from '../../ui';
import {
  directionsUrl,
  routeFieldLimits,
  validateRouteDraft,
  type RouteDraft,
  type SavedRoute,
} from './model';
import { maximumSavedRoutes, RouteSaveError } from './repository';
import { useSavedRoutes } from './useSavedRoutes';

type RouteEditor = 'new' | SavedRoute;

type RoutesScreenProps = {
  initiallyCreating?: boolean;
  onBack?: () => void;
  onDone?: (route: SavedRoute) => void;
};

const blank: RouteDraft = { label: '', origin: '', destination: '' };

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  startAligned: { alignItems: 'flex-start' },
  actions: { flexWrap: 'wrap' },
});

function RouteCard({
  route,
  onEdit,
}: {
  route: SavedRoute;
  onEdit: () => void;
}) {
  const { colors, spacing } = useTheme();
  const [openError, setOpenError] = useState(false);

  async function open() {
    setOpenError(false);
    try {
      await Linking.openURL(directionsUrl(route));
    } catch {
      setOpenError(true);
    }
  }

  return (
    <Card>
      <Row>
        <ThemedText
          accessibilityRole="header"
          style={styles.grow}
          variant="subheading"
        >
          {route.label}
        </ThemedText>
        <IconButton
          icon={<Pencil color={colors.primary} size={18} />}
          label={`${route.label}を編集する`}
          onPress={onEdit}
          variant="plain"
        />
      </Row>
      <View style={{ gap: spacing.sm }}>
        <Row style={styles.startAligned}>
          <Circle color={colors.mutedText} size={16} />
          <ThemedText
            accessibilityLabel={`出発地は${route.origin}です`}
            style={styles.grow}
            variant="small"
          >
            {route.origin}
          </ThemedText>
        </Row>
        <Row style={styles.startAligned}>
          <MapPin color={colors.primary} size={16} />
          <ThemedText
            accessibilityLabel={`目的地は${route.destination}です`}
            style={styles.grow}
            variant="small"
          >
            {route.destination}
          </ThemedText>
        </Row>
      </View>
      <Button
        icon={<ExternalLink color={colors.primary} size={16} />}
        label="Google マップで開く"
        onPress={() => void open()}
        variant="secondary"
      />
      {openError ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          tone="danger"
          variant="small"
        >
          Google マップを開けませんでした。もう一度試してください。
        </ThemedText>
      ) : null}
    </Card>
  );
}

function RouteForm({
  editing,
  onCancel,
  onSaved,
}: {
  editing: RouteEditor;
  onCancel: () => void;
  onSaved: (route: SavedRoute) => void;
}) {
  const { save, remove } = useSavedRoutes();
  const [fields, setFields] = useState<RouteDraft>(
    editing === 'new' ? blank : editing,
  );
  const [submitted, setSubmitted] = useState(false);
  const [working, setWorking] = useState<'save' | 'remove' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  const { draft, errors } = validateRouteDraft(fields);
  const existing = editing === 'new' ? undefined : editing;
  const busy = working !== null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function update(field: keyof RouteDraft, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    setMessage(null);
  }

  async function submit() {
    if (pending.current) return;
    setSubmitted(true);
    setMessage(null);
    if (Object.keys(errors).length) return;
    pending.current = true;
    setWorking('save');
    Keyboard.dismiss();

    let saved: SavedRoute;
    try {
      saved = await save(draft, existing?.id);
    } catch (caught) {
      const storageError =
        '経路を保存できませんでした。もう一度試してください。';
      if (caught instanceof RouteSaveError && caught.reason === 'full') {
        setMessage(
          `経路は${maximumSavedRoutes}件まで保存できます。使わない経路を削除してください。`,
        );
      } else if (
        caught instanceof RouteSaveError &&
        caught.reason === 'missing'
      ) {
        setMessage(
          'この経路は削除されました。一覧に戻って経路を追加してください。',
        );
      } else {
        setMessage(storageError);
      }
      return;
    } finally {
      pending.current = false;
      setWorking(null);
    }
    if (mounted.current) onSaved(saved);
  }

  async function deleteRoute() {
    if (!existing || pending.current) return;
    pending.current = true;
    setWorking('remove');
    setMessage(null);
    try {
      await remove(existing.id);
    } catch {
      setMessage('経路を削除できませんでした。もう一度試してください。');
      return;
    } finally {
      pending.current = false;
      setWorking(null);
    }
    if (mounted.current) onCancel();
  }

  return (
    <>
      <Card>
        <TextField
          autoCapitalize="none"
          editable={!busy}
          error={submitted ? errors.label : undefined}
          label="経路に名前を付ける"
          maxLength={routeFieldLimits.label}
          onChangeText={(value) => update('label', value)}
          placeholder="海沿いを走る"
          value={fields.label}
        />
        <TextField
          autoCapitalize="none"
          editable={!busy}
          error={submitted ? errors.origin : undefined}
          label="出発地を入力する"
          maxLength={routeFieldLimits.origin}
          onChangeText={(value) => update('origin', value)}
          placeholder="長岡駅"
          value={fields.origin}
        />
        <TextField
          autoCapitalize="none"
          editable={!busy}
          error={submitted ? errors.destination : undefined}
          label="目的地を入力する"
          maxLength={routeFieldLimits.destination}
          onChangeText={(value) => update('destination', value)}
          placeholder="寺泊魚の市場通り"
          value={fields.destination}
        />
        <ThemedText tone="muted" variant="small">
          地名、住所、緯度と経度で指定できます。経路はこの端末に保存します。
        </ThemedText>
        <Row style={styles.actions}>
          <Button
            disabled={busy || confirmDelete}
            label="経路を保存する"
            loading={working === 'save'}
            onPress={() => void submit()}
          />
          <Button
            disabled={busy}
            label="取り消す"
            onPress={onCancel}
            variant="ghost"
          />
        </Row>
      </Card>
      {existing && !confirmDelete ? (
        <Button
          disabled={busy}
          label="この経路を削除する"
          onPress={() => {
            Keyboard.dismiss();
            setConfirmDelete(true);
          }}
          variant="ghost"
        />
      ) : null}
      {existing && confirmDelete ? (
        <Card>
          <ThemedText accessibilityRole="header" variant="subheading">
            この経路を削除しますか？
          </ThemedText>
          <ThemedText tone="muted" variant="small">
            「{existing.label}」を端末から削除します。
          </ThemedText>
          <Row style={styles.actions}>
            <Button
              disabled={busy}
              label="削除する"
              loading={working === 'remove'}
              onPress={() => void deleteRoute()}
              variant="danger"
            />
            <Button
              disabled={busy}
              label="削除を取り消す"
              onPress={() => {
                setConfirmDelete(false);
                setMessage(null);
              }}
              variant="ghost"
            />
          </Row>
        </Card>
      ) : null}
      {message ? (
        <ThemedText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          tone="danger"
        >
          {message}
        </ThemedText>
      ) : null}
    </>
  );
}

export function RoutesScreen({
  initiallyCreating = false,
  onBack,
  onDone,
}: RoutesScreenProps) {
  const { colors } = useTheme();
  const { routes, status, reload } = useSavedRoutes();
  const [editing, setEditing] = useState<RouteEditor | null>(
    initiallyCreating ? 'new' : null,
  );
  const [refreshing, setRefreshing] = useState(false);

  function refresh() {
    setRefreshing(true);
    void reload().finally(() => setRefreshing(false));
  }

  function cancel() {
    if (initiallyCreating && onBack) {
      onBack();
    } else {
      setEditing(null);
    }
  }

  return (
    <Screen onRefresh={editing ? undefined : refresh} refreshing={refreshing}>
      <Row>
        {!editing && onBack ? (
          <IconButton
            icon={<ArrowLeft color={colors.primary} size={22} />}
            label="前の画面に戻る"
            onPress={onBack}
            variant="plain"
          />
        ) : null}
        <View style={styles.grow}>
          <ScreenHeader
            action={
              !editing && status === 'ready' && routes.length ? (
                <IconButton
                  icon={<Plus color={colors.primary} size={22} />}
                  label="経路を追加する"
                  onPress={() => setEditing('new')}
                />
              ) : undefined
            }
            title={
              editing === 'new'
                ? '経路を追加する'
                : editing
                  ? '経路を編集する'
                  : 'よく走る経路を見る'
            }
          />
        </View>
      </Row>
      {editing ? (
        <RouteForm
          key={editing === 'new' ? 'new' : editing.id}
          editing={editing}
          onCancel={cancel}
          onSaved={(route) => {
            setEditing(null);
            onDone?.(route);
          }}
        />
      ) : status === 'loading' ? (
        <State loading title="経路を読み込んでいます" />
      ) : status === 'error' ? (
        <State
          message={refreshInstruction()}
          title="経路を読み込めませんでした"
        />
      ) : routes.length === 0 ? (
        <State
          actionLabel="経路を追加する"
          message="出発地と目的地を保存すると、Google マップで経路をすぐに開けます。"
          onAction={() => setEditing('new')}
          title="まだ経路を保存していません"
        />
      ) : (
        <>
          <ThemedText tone="muted" variant="small">
            Google
            マップでは車での経路を表示します。二輪車の通行規制を確認してください。
          </ThemedText>
          {routes.map((route) => (
            <RouteCard
              key={route.id}
              onEdit={() => setEditing(route)}
              route={route}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
