import { useFocusEffect } from 'expo-router';
import { RefreshCw } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { RefreshControl } from 'react-native';

import { api, messageForError, type Spot } from '../../api';
import { useSession } from '../../session';
import {
  Button,
  IconButton,
  Screen,
  ScreenHeader,
  State,
  useTheme,
} from '../../ui';
import { SpotCard } from '../discover/SpotCard';
import { nextSpotCursor, type SpotCursor } from '../discover/spotPage';
import { favoriteFor, useFavorites } from '../favorites';

const edges = ['top', 'left', 'right'] as const;
const pageSize = 20;

type LoadAction = 'initial' | 'refresh' | 'more';

type Results = { token: string; spots: Spot[]; nextCursor: SpotCursor | null };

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
  const { changes, toggle, beginRead, subscribe } = useFavorites();
  const request = useRef<AbortController | null>(null);
  const current = result?.token === token ? result : null;
  const spots =
    current?.spots.filter((spot) => favoriteFor(changes, spot).saved) ?? [];

  const load = useCallback(
    async (action: LoadAction, cursor: SpotCursor | null = null) => {
      if (!token || (request.current && action === 'more')) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(action);
      setLoadError(null);
      const reconcile = beginRead();
      try {
        const page = await api.listSpots(
          { saved: true, limit: pageSize, ...cursor },
          token,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          reconcile(page);
          setResult((previous) => {
            const earlier =
              action === 'more' && previous?.token === token
                ? previous.spots
                : [];
            const ids = new Set(earlier.map((spot) => spot.id));
            return {
              token,
              spots: [...earlier, ...page.filter((spot) => !ids.has(spot.id))],
              nextCursor: nextSpotCursor(page, pageSize),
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
    [token, beginRead],
  );

  useFocusEffect(
    useCallback(() => {
      void load('initial');
      // A save started on another screen may finish after this list loads.
      const unsubscribe = subscribe((added) => {
        if (added) void load('refresh');
      });
      return () => {
        unsubscribe();
        request.current?.abort();
        request.current = null;
      };
    }, [load, subscribe]),
  );

  const refresh = () => void load('refresh');
  const loadMore = () => {
    if (current?.nextCursor != null) void load('more', current.nextCursor);
  };
  const busy = loading !== null;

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
          {!loadError && spots.length === 0 && current?.nextCursor == null ? (
            <State
              message="スポットを開いて「保存する」を押してください。"
              title="まだ保存していません"
            />
          ) : null}
          {spots.map((spot) => (
            <SpotCard
              key={spot.id}
              onOpen={() => onOpenSpot(spot.id)}
              onToggleSaved={() => void toggle(spot)}
              saveBusy={busy || changes.get(spot.id)?.pending}
              saveError={changes.get(spot.id)?.error}
              spot={spot}
            />
          ))}
          {current?.nextCursor != null ? (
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
