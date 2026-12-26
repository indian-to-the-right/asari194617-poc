import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';

import { api, messageForError, type Spot, type SpotCategory } from '@/api';

import { favoriteFor, useFavorites } from '../favorites';
import { nextSpotCursor, type SpotCursor } from './spotPage';

const PAGE_SIZE = 16;
const MAX_PAGE_SIZE = 100;
type RequestKind = 'initial' | 'refresh' | 'more' | 'revalidate';

type SearchResults = {
  token: string | null;
  error: string | null;
  nextCursor: SpotCursor | null;
  pending: RequestKind | null;
  spots: Spot[];
};

const initialResults: SearchResults = {
  token: null,
  error: null,
  nextCursor: null,
  pending: 'initial',
  spots: [],
};

export function useSpotSearch(
  query: string,
  category: SpotCategory | undefined,
  token: string | null,
) {
  const [results, setResults] = useState(initialResults);
  const active = useRef<AbortController | null>(null);
  const fetchedSize = useRef(0);
  const { changes, toggle, beginRead } = useFavorites();
  const lastFilter = useRef<{
    query: string;
    category?: SpotCategory;
    token: string | null;
  } | null>(null);

  const request = useCallback(
    async (
      kind: RequestKind,
      cursor: SpotCursor | null = null,
      limit = PAGE_SIZE,
    ) => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      const reconcile = beginRead();
      setResults((previous) =>
        kind === 'initial'
          ? initialResults
          : { ...previous, error: null, pending: kind },
      );
      try {
        const spots = await api.listSpots(
          { q: query, category, ...cursor, limit },
          token,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        fetchedSize.current =
          (kind === 'more' ? fetchedSize.current : 0) + spots.length;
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
            token,
            error: null,
            nextCursor: nextSpotCursor(spots, limit),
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
            '通信状況を確認して、もう一度お試しください。',
          ),
          pending: null,
        }));
      } finally {
        if (active.current === controller) active.current = null;
      }
    },
    [query, category, token, beginRead],
  );

  useFocusEffect(
    useCallback(() => {
      const previous = lastFilter.current;
      const unchanged =
        previous?.query === query &&
        previous.category === category &&
        previous.token === token;
      lastFilter.current = { query, category, token };
      if (unchanged) {
        const limit = Math.min(
          MAX_PAGE_SIZE,
          Math.max(PAGE_SIZE, fetchedSize.current),
        );
        void request('revalidate', null, limit);
      } else {
        fetchedSize.current = 0;
        void request('initial');
      }
      return () => active.current?.abort();
    }, [request, query, category, token]),
  );

  const spots = useMemo(() => {
    if (results.token !== token) return [];
    if (changes.size === 0) return results.spots;
    return results.spots.map((spot) => {
      const { saved } = favoriteFor(changes, spot);
      return saved === spot.saved ? spot : { ...spot, saved };
    });
  }, [results.token, results.spots, token, changes]);

  return {
    ...results,
    refresh: () => {
      void request('refresh');
    },
    loadMore: () => {
      if (results.nextCursor !== null && active.current === null) {
        void request('more', results.nextCursor);
      }
    },
    changes,
    toggle,
    spots,
  };
}
