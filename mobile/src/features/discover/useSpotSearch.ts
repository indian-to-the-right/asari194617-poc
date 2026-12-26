import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';

import {
  api,
  messageForError,
  type Spot,
  type SpotCategory,
  type SpotFilters,
} from '@/api';

import { favoriteFor, useFavorites } from '../favorites';
import { nextSpotCursor, type SpotCursor } from './spotPage';

type RequestKind = 'initial' | 'refresh' | 'more';
type Scope = { filters: SpotFilters; token: string | null };

type SearchResults = {
  scope: Scope;
  atRead: ReturnType<typeof useFavorites>['changes'];
  error: string | null;
  nextCursor: SpotCursor | null;
  pending: RequestKind | null;
  spots: Spot[];
};

function initialResults(scope: Scope): SearchResults {
  return {
    scope,
    atRead: new Map(),
    error: null,
    nextCursor: null,
    pending: 'initial',
    spots: [],
  };
}

export function useSpotSearch(
  query: string,
  category: SpotCategory | undefined,
  token: string | null,
) {
  const scope = useMemo(
    () => ({ filters: { q: query, category }, token }),
    [query, category, token],
  );
  return useSpotPages(scope, 16);
}

export function useSavedSpots(token: string | null) {
  const scope = useMemo(() => ({ filters: { saved: true }, token }), [token]);
  const page = useSpotPages(scope, 20);
  const { spots: rows, changes, atRead, nextCursor, pending } = page;
  const spots = useMemo(() => {
    if (pending === 'initial') return [];
    const visible = rows.filter((spot) => spot.saved);
    const additions: Spot[] = [];
    // Insert new favorites from other tabs only within the loaded range.
    // A refresh supersedes older additions, even if another device removed them.
    for (const [id, change] of changes) {
      const spot = change.addedSpot;
      if (!spot || atRead.get(id)?.addedSpot === spot) continue;
      if (
        nextCursor &&
        (spot.created_at < nextCursor.before_created_at ||
          (spot.created_at === nextCursor.before_created_at &&
            id < nextCursor.before_id))
      )
        continue;
      additions.push(spot);
    }
    if (!additions.length) return visible;
    const ids = new Set(visible.map((spot) => spot.id));
    return visible
      .concat(additions.filter((spot) => !ids.has(spot.id)))
      .sort((a, b) => {
        if (a.created_at === b.created_at) return b.id - a.id;
        return a.created_at > b.created_at ? -1 : 1;
      });
  }, [rows, changes, atRead, nextCursor, pending]);
  return { ...page, spots };
}

function useSpotPages(scope: Scope, pageSize: number) {
  const { filters, token } = scope;
  const [results, setResults] = useState(() => initialResults(scope));
  const active = useRef<AbortController | null>(null);
  const detailRead = useRef<AbortController | null>(null);
  const loaded = useRef<Scope | null>(null);
  const visited = useRef<number | null>(null);
  const { changes, toggle, beginRead, getSnapshot } = useFavorites();

  const request = useCallback(
    async (kind: RequestKind, cursor: SpotCursor | null = null) => {
      if (filters.saved && !token) return;
      if (kind !== 'more') detailRead.current?.abort();
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      const reconcile = beginRead();
      const atRead = getSnapshot();
      setResults((previous) =>
        kind === 'initial'
          ? initialResults(scope)
          : { ...previous, error: null, pending: kind },
      );
      try {
        const spots = await api.listSpots(
          { ...filters, ...cursor, limit: pageSize },
          token,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        loaded.current = scope;
        reconcile(spots);
        setResults((previous) => {
          const merged = new Map(
            (kind === 'more' ? previous.spots : []).map((spot) => [
              spot.id,
              spot,
            ]),
          );
          spots.forEach((spot) => merged.set(spot.id, spot));
          return {
            scope,
            atRead: kind === 'more' ? previous.atRead : atRead,
            error: null,
            nextCursor: nextSpotCursor(spots, pageSize),
            pending: null,
            spots: [...merged.values()],
          };
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResults((previous) => ({
          ...previous,
          error: messageForError(
            error,
            filters.saved
              ? '保存したスポットを読み込めませんでした。'
              : '通信状況を確認して、もう一度お試しください。',
          ),
          pending: null,
        }));
      } finally {
        if (active.current === controller) active.current = null;
      }
    },
    [scope, filters, pageSize, token, beginRead, getSnapshot],
  );

  useFocusEffect(
    useCallback(() => {
      const id = visited.current;
      visited.current = null;
      if (loaded.current !== scope) {
        void request('initial');
      } else if (id !== null) {
        const controller = new AbortController();
        detailRead.current = controller;
        // Only the visited row needs new metadata (e.g. its post count).
        const reconcile = beginRead();
        void api
          .getSpot(id, token, controller.signal)
          .then((fresh) => {
            if (controller.signal.aborted) return;
            reconcile([fresh]);
            setResults((previous) => ({
              ...previous,
              spots: previous.spots.map((spot) =>
                spot.id === id ? fresh : spot,
              ),
            }));
          })
          .catch(() => {
            // Keep the existing row if the background read fails.
          });
      }
      return () => {
        detailRead.current?.abort();
        detailRead.current = null;
        if (!active.current) return;
        active.current.abort();
        active.current = null;
        setResults((previous) => ({ ...previous, pending: null }));
      };
    }, [request, scope, token, beginRead]),
  );

  const page = results.scope === scope ? results : initialResults(scope);
  const spots = useMemo(() => {
    if (!changes.size) return page.spots;
    return page.spots.map((spot) => {
      const { saved } = favoriteFor(changes, spot);
      return saved === spot.saved ? spot : { ...spot, saved };
    });
  }, [page.spots, changes]);
  return {
    ...page,
    refresh: () => {
      void request('refresh');
    },
    loadMore: () => {
      if (page.nextCursor !== null && active.current === null) {
        void request('more', page.nextCursor);
      }
    },
    visit: (id: number) => {
      visited.current = id;
    },
    changes,
    toggle,
    spots,
  };
}
