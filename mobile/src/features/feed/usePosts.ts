import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useReducer, useRef } from 'react';

import { api, messageForError, type Post } from '@/api';

import {
  initialPage,
  pageSize,
  updatePostPage,
  type LoadPhase,
} from './postPage';

export function usePosts(spotId: number | undefined, token: string | null) {
  const [page, dispatch] = useReducer(updatePostPage, initialPage);
  const scope = useMemo(() => ({ spotId, token }), [spotId, token]);
  const loadedScope = useRef<typeof scope | null>(null);
  const active = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
  }, []);

  const read = useCallback(
    async (offset: number, phase: LoadPhase) => {
      cancel();
      const request = new AbortController();
      active.current = request;
      dispatch({ type: 'load', phase });
      try {
        const results = await api.listPosts(
          { spot_id: scope.spotId, limit: pageSize, offset },
          scope.token,
          request.signal,
        );
        if (!request.signal.aborted) {
          loadedScope.current = scope;
          dispatch({ type: 'loaded', results, offset });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          dispatch({
            type: 'failed',
            message: messageForError(error, '投稿を読み込めませんでした。'),
            offset,
          });
        }
      } finally {
        if (active.current === request) active.current = null;
      }
    },
    [cancel, scope],
  );

  useFocusEffect(
    useCallback(() => {
      if (loadedScope.current !== scope) void read(0, 'initial');
      return () => {
        if (!active.current) return;
        cancel();
        dispatch({ type: 'cancel' });
      };
    }, [cancel, read, scope]),
  );

  function applyChange(action: Parameters<typeof updatePostPage>[1]) {
    cancel();
    dispatch(action);
  }

  return {
    page,
    refresh: () => void read(0, 'refresh'),
    loadMore: () => {
      if (page.nextOffset !== null && !active.current)
        void read(page.nextOffset, 'more');
    },
    prepend: (post: Post) => applyChange({ type: 'prepend', post }),
    remove: (id: number) => applyChange({ type: 'remove', id }),
    setLiked: (id: number, liked: boolean) =>
      applyChange({ type: 'like', id, liked }),
  };
}
