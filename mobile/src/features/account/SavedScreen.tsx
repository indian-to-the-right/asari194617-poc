import { RefreshCw } from 'lucide-react-native';
import { RefreshControl } from 'react-native';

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
import { useSavedSpots } from '../discover/useSpotSearch';

const edges = ['top', 'left', 'right'] as const;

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
  const {
    changes,
    toggle,
    pending: loading,
    spots,
    error: loadError,
    loadMore,
    refresh,
    nextCursor,
    visit,
  } = useSavedSpots(token);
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
      {status === 'loading' || (token && !spots.length && loading) ? (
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
          {!loadError && spots.length === 0 && nextCursor == null ? (
            <State
              message="スポットを開いて「保存する」を押してください。"
              title="まだ保存していません"
            />
          ) : null}
          {spots.map((spot) => (
            <SpotCard
              key={spot.id}
              onOpen={() => {
                visit(spot.id);
                onOpenSpot(spot.id);
              }}
              onToggleSaved={() => void toggle(spot)}
              saveBusy={busy || changes.get(spot.id)?.pending}
              saveError={changes.get(spot.id)?.error}
              spot={spot}
            />
          ))}
          {nextCursor != null ? (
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
