import { useFocusEffect } from 'expo-router';
import { RefreshCw } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { RefreshControl } from 'react-native';

import { api, messageForError, type Spot } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  Card,
  IconButton,
  Screen,
  ScreenHeader,
  State,
  ThemedText,
  useTheme,
} from '../../ui';
import { SpotCard } from '../discover/SpotCard';

const edges = ['top', 'left', 'right'] as const;
const pageSize = 20;

type LoadAction = 'initial' | 'refresh' | 'more';

type Results = { token: string; spots: Spot[]; nextOffset: number | null };

type SavedScreenProps = {
  onOpenSpot: (id: number) => void;
  onRequireAccount: () => void;
};

export function SavedScreen({
  onOpenSpot,
  onRequireAccount,
}: SavedScreenProps) {
  const { restoreError, retry, status, token } = useSession();
  const { colors } = useTheme();
  const [result, setResult] = useState<Results | null>(null);
  const [loading, setLoading] = useState<LoadAction | null>('initial');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const current = result?.token === token ? result : null;
  const spots = current?.spots ?? [];

  const load = useCallback(
    async (action: LoadAction, offset = 0) => {
      if (!token || mutation.current || (request.current && action === 'more'))
        return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(action);
      setLoadError(null);
      setRemoveError(null);
      try {
        const page = await api.listSpots(
          { saved: true, limit: pageSize, offset },
          token,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setResult((previous) => {
            const earlier =
              action === 'more' && previous?.token === token
                ? previous.spots
                : [];
            const ids = new Set(earlier.map((spot) => spot.id));
            return {
              token,
              spots: [...earlier, ...page.filter((spot) => !ids.has(spot.id))],
              nextOffset:
                page.length === pageSize ? offset + page.length : null,
            };
          });
        }
      } catch (caught) {
        if (!controller.signal.aborted) {
          setLoadError(
            messageForError(caught, '保存したスポットを読み込めませんでした。'),
          );
        }
      } finally {
        if (request.current === controller) {
          request.current = null;
          setLoading(null);
        }
      }
    },
    [token],
  );

  useFocusEffect(
    useCallback(() => {
      void load('initial');
      return () => {
        request.current?.abort();
        request.current = null;
      };
    }, [load]),
  );

  async function remove(id: number) {
    if (!token || request.current || mutation.current) return;
    mutation.current = true;
    setRemoving(id);
    setRemoveError(null);
    try {
      await api.setFavorite(id, false, token);
      setResult((previous) =>
        previous?.token === token
          ? {
              ...previous,
              spots: previous.spots.filter((spot) => spot.id !== id),
              nextOffset:
                previous.nextOffset === null ? null : previous.nextOffset - 1,
            }
          : previous,
      );
    } catch (caught) {
      setRemoveError(messageForError(caught, '保存を取り消せませんでした。'));
    } finally {
      mutation.current = false;
      setRemoving(null);
    }
  }

  const refresh = () => void load('refresh');
  const loadMore = () => {
    if (current?.nextOffset != null) void load('more', current.nextOffset);
  };
  const busy = loading !== null || removing !== null;

  return (
    <Screen
      edges={edges}
      refreshControl={
        token ? (
          <RefreshControl
            colors={[colors.primary]}
            onRefresh={refresh}
            refreshing={loading === 'refresh'}
            tintColor={colors.primary}
          />
        ) : undefined
      }
    >
      <ScreenHeader
        action={
          token ? (
            <IconButton
              disabled={busy}
              icon={<RefreshCw color={colors.primary} size={20} />}
              label="更新する"
              onPress={refresh}
            />
          ) : undefined
        }
        title="保存した場所を見る"
      />
      {status === 'loading' || (token && !current && loading) ? (
        <State loading title="読み込んでいます" />
      ) : restoreError ? (
        <State
          actionLabel="再試行する"
          message={restoreError}
          onAction={() => void retry()}
          title="ログイン状態を確認できませんでした"
        />
      ) : !token ? (
        <State
          actionLabel="ログインする"
          message="ログインすると、保存したスポットを見返せます。"
          onAction={onRequireAccount}
          title="ログインしてください"
        />
      ) : (
        <>
          {loadError ? (
            <State
              actionLabel="再試行する"
              onAction={refresh}
              title={loadError}
            />
          ) : null}
          {removeError ? (
            <Card>
              <ThemedText
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                tone="danger"
                variant="small"
              >
                {removeError}
              </ThemedText>
            </Card>
          ) : null}
          {!loadError && spots.length === 0 && current?.nextOffset == null ? (
            <State
              message="スポットを開いて「保存する」を押してください。"
              title="まだ保存していません"
            />
          ) : null}
          {spots.map((spot) => (
            <SpotCard
              key={spot.id}
              onOpen={() => onOpenSpot(spot.id)}
              onToggleSaved={() => void remove(spot.id)}
              saveBusy={busy}
              spot={spot}
            />
          ))}
          {current?.nextOffset != null ? (
            <Button
              disabled={busy && loading !== 'more'}
              label="もっと見る"
              loading={loading === 'more'}
              onPress={loadMore}
              variant="secondary"
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}
