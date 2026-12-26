import { useSession } from '../../session';
import {
  Button,
  refreshInstruction,
  Screen,
  ScreenHeader,
  State,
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

  function refreshSaved() {
    if (restoreError) void retry();
    else refresh();
  }

  return (
    <Screen
      edges={edges}
      onRefresh={token || restoreError ? refreshSaved : undefined}
      refreshing={status === 'loading' || loading === 'refresh'}
    >
      <ScreenHeader title="保存済み" />
      {status === 'loading' || (token && !spots.length && loading) ? (
        <State loading title="読み込んでいます" />
      ) : restoreError ? (
        <State
          message={`${restoreError}\n${refreshInstruction()}`}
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
            <State message={refreshInstruction()} title={loadError} />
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
