import { messageForError, type Spot } from '../../api';

type SpotFlag = Pick<Spot, 'id' | 'saved'>;
type Favorite = {
  saved: boolean;
  pending: boolean;
  error?: string;
  addedSpot?: Spot;
};
type Changes = ReadonlyMap<number, Favorite>;
type Save = (id: number, saved: boolean, token: string) => Promise<void>;

export function favoriteFor(changes: Changes, spot: SpotFlag): Favorite {
  return changes.get(spot.id) ?? { saved: spot.saved, pending: false };
}

// A new store is created for each session. Only spots changed during this
// session need an override for screens still displaying an older response.
export function createFavoriteStore(token: string | null, save: Save) {
  let snapshot: Changes = new Map();
  const listeners = new Set<(added: boolean) => void>();
  let sequence = 0;
  const versions = new Map<number, number>();

  function publish(changes: Changes, added = false) {
    snapshot = changes;
    listeners.forEach((listen) => listen(added));
  }

  function update(id: number, status: Favorite, added = false) {
    versions.set(id, ++sequence);
    publish(new Map(snapshot).set(id, status), added);
  }

  async function toggle(spot: SpotFlag | Spot) {
    const { id } = spot;
    const { saved, pending, addedSpot } = favoriteFor(snapshot, spot);
    if (!token || pending) return;
    update(id, { saved, pending: true, addedSpot });
    try {
      await save(id, !saved, token);
      update(
        id,
        {
          saved: !saved,
          pending: false,
          addedSpot:
            !saved && 'created_at' in spot
              ? { ...spot, saved: true }
              : undefined,
        },
        !saved,
      );
    } catch (error) {
      update(id, {
        saved,
        addedSpot,
        pending: false,
        error: messageForError(error, '保存状態を変更できませんでした。'),
      });
    }
  }

  // A read started before a write completed may contain the old value.
  // Later reads must still be able to reflect changes from other devices.
  function beginRead() {
    const version = ++sequence;
    return (spots: SpotFlag[]) => {
      let changes: Map<number, Favorite> | undefined;
      for (const { id, saved } of spots) {
        const previous = snapshot.get(id);
        if (!previous || previous.pending || (versions.get(id) ?? 0) > version)
          continue;
        versions.set(id, version);
        if (previous.saved === saved) continue;
        changes ??= new Map(snapshot);
        changes.set(id, { saved, pending: false });
      }
      if (changes) publish(changes);
    };
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: (added: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    beginRead,
    toggle,
  };
}
