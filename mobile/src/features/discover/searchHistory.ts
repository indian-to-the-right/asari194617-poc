export const MAX_SEARCH_LENGTH = 120;
const MAX_HISTORY_LENGTH = 5;

export const SEARCH_HISTORY_STORAGE_KEY = 'yorimichi-ride.spot-searches.v1';

export const SEED_SEARCH_TERMS = [
  '角田浜',
  '道の駅',
  '新潟市',
  '温泉',
  'カフェ',
  '八方台',
  '燕市',
] as const;

export type HistoryDeletion =
  { type: 'remove'; query: string } | { type: 'clear' };

type HistoryAction = { type: 'remember'; query: string } | HistoryDeletion;

type HistoryStorage = {
  read: () => Promise<string | null>;
  write: (data: string) => Promise<void>;
};

const empty: readonly string[] = [];

export function cleanSearchTerm(query: string): string {
  return query
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, MAX_SEARCH_LENGTH)
    .trimEnd();
}

export function searchTermKey(query: string): string {
  return cleanSearchTerm(query.normalize('NFKC')).toLowerCase();
}

function updateHistory(
  history: readonly string[],
  action: HistoryAction,
): readonly string[] {
  if (action.type === 'clear') return empty;
  const query = cleanSearchTerm(action.query);
  if (!query) return history;

  const key = searchTermKey(query);
  const others = history.filter((previous) => searchTermKey(previous) !== key);
  return action.type === 'remember'
    ? [query, ...others].slice(0, MAX_HISTORY_LENGTH)
    : others;
}

function decodeHistory(raw: string | null): readonly string[] {
  if (!raw || raw.length > 2_048) return empty;
  const decoded: unknown = JSON.parse(raw);
  if (!Array.isArray(decoded)) return empty;
  return decoded
    .filter((item): item is string => typeof item === 'string')
    .reduceRight<readonly string[]>(
      (history, query) => updateHistory(history, { type: 'remember', query }),
      empty,
    );
}

export function createSearchHistory(storage: HistoryStorage) {
  let snapshot = empty;
  let pending: Promise<void> | undefined;
  const subscribers = new Set<() => void>();

  function publish(next: readonly string[]) {
    snapshot = next;
    subscribers.forEach((listener) => listener());
  }

  function load(): Promise<void> {
    pending ??= Promise.resolve()
      .then(storage.read)
      .then((raw) => publish(decodeHistory(raw)))
      .catch(() => publish(empty));
    return pending;
  }

  function dispatch(action: HistoryAction): Promise<boolean> {
    const result = load().then(async () => {
      const next = updateHistory(snapshot, action);
      const changed =
        next.length !== snapshot.length ||
        next.some((item, index) => item !== snapshot[index]);
      const remembering = action.type === 'remember';
      if (remembering) {
        if (!changed) return true;
        // Searches can still be recalled during this session without storage.
        publish(next);
      }
      try {
        await storage.write(JSON.stringify(next));
      } catch {
        return false;
      }
      // Keep the delete controls available until the change is durable.
      if (!remembering && changed) publish(next);
      return true;
    });
    pending = result.then(() => undefined);
    return result;
  }

  return {
    load,
    dispatch,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => empty,
    subscribe(listener: () => void) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
  };
}
