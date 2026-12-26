import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { api, messageForError, type Spot, type SpotCategory } from '@/api';

const PAGE_SIZE = 16;
const MAX_PAGE_SIZE = 100;
const MAX_OFFSET = 10_000;
type RequestKind = 'initial' | 'refresh' | 'more' | 'revalidate';

type SearchResults = {
  error: string | null;
  nextOffset: number | null;
  pending: RequestKind | null;
  spots: Spot[];
};

const initialResults: SearchResults = {
  error: null,
  nextOffset: null,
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
  const savesDuringRequest = useRef(new Map<number, boolean>());
  const lastFilter = useRef<{
    query: string;
    category?: SpotCategory;
    token: string | null;
  } | null>(null);

  const request = useCallback(
    async (kind: RequestKind, offset = 0, limit = PAGE_SIZE) => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      savesDuringRequest.current.clear();
      setResults((previous) =>
        kind === 'initial'
          ? initialResults
          : { ...previous, error: null, pending: kind },
      );
      try {
        const spots = await api.listSpots(
          { q: query, category, offset, limit },
          token,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const nextOffset = offset + spots.length;
        fetchedSize.current = nextOffset;
        const updated = spots.map((spot) => {
          const saved = savesDuringRequest.current.get(spot.id);
          return saved === undefined ? spot : { ...spot, saved };
        });
        setResults((previous) => {
          const merged = new Map(
            (kind === 'more' ? previous.spots : []).map((spot) => [
              spot.id,
              spot,
            ]),
          );
          updated.forEach((spot) => merged.set(spot.id, spot));
          return {
            error: null,
            nextOffset:
              spots.length === limit && nextOffset <= MAX_OFFSET
                ? nextOffset
                : null,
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
    [query, category, token],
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
        void request('revalidate', 0, limit);
      } else {
        fetchedSize.current = 0;
        void request('initial');
      }
      return () => active.current?.abort();
    }, [request, query, category, token]),
  );

  return {
    ...results,
    refresh: () => {
      void request('refresh');
    },
    loadMore: () => {
      if (results.nextOffset !== null && active.current === null) {
        void request('more', results.nextOffset);
      }
    },
    setSaved: (id: number, saved: boolean, savedBy: string) => {
      if (lastFilter.current?.token !== savedBy) return;
      if (active.current) savesDuringRequest.current.set(id, saved);
      setResults((previous) => ({
        ...previous,
        spots: previous.spots.map((spot) =>
          spot.id === id ? { ...spot, saved } : spot,
        ),
      }));
    },
  };
}
