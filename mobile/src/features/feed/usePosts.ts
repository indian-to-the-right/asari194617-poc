import { useFocusEffect } from 'expo-router';
import {
  useCallback,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react';

import { api, messageForError, type Post, type PostFilters } from '@/api';

import { postChangesFor, visiblePosts } from './postChanges';
import {
  before,
  collectNewerPosts,
  initialPage,
  pageSize,
  updatePostPage,
  type LoadPhase,
  type PageDirection,
  type PostCursor,
} from './postPage';

export function usePosts(
  spotId: number | undefined,
  token: string | null,
  located = false,
) {
  const [page, dispatch] = useReducer(updatePostPage, initialPage);
  const updates = useMemo(() => postChangesFor(token), [token]);
  const changes = useSyncExternalStore(
    updates.subscribe,
    updates.getSnapshot,
    updates.getSnapshot,
  );
  const posts = useMemo(
    () => visiblePosts(page.posts, changes),
    [page.posts, changes],
  );
  const scope = useMemo(
    () => ({ spotId, token, located }),
    [spotId, token, located],
  );
  const loadedScope = useRef<typeof scope | null>(null);
  const completedOlderPage = useRef<{
    scope: typeof scope;
    bound: PostCursor;
  } | null>(null);
  const active = useRef<{
    controller: AbortController;
    phase: LoadPhase;
  } | null>(null);
  const cancel = useCallback(() => {
    active.current?.controller.abort();
    active.current = null;
  }, []);

  const read = useCallback(
    async (phase: LoadPhase, direction: PageDirection, bound?: PostCursor) => {
      if (
        active.current &&
        (phase !== 'refresh' || active.current.phase === 'refresh')
      )
        return;
      cancel();
      const controller = new AbortController();
      const atStart = updates.getSnapshot();
      active.current = { controller, phase };
      dispatch({ type: 'load', phase });

      function fetchPage(filters: PostFilters) {
        return api.listPosts(
          {
            spot_id: scope.spotId,
            located: scope.located || undefined,
            ...filters,
          },
          scope.token,
          controller.signal,
        );
      }

      try {
        const results =
          direction === 'newer' && bound
            ? await collectNewerPosts(bound, fetchPage)
            : await fetchPage({
                limit: pageSize,
                ...(bound ? before(bound) : {}),
              });
        if (!controller.signal.aborted) {
          if (
            direction === 'older' &&
            bound &&
            results.at(-1)?.id === bound.id
          ) {
            throw new Error('The post cursor did not advance');
          }
          updates.syncCounts(results, atStart);
          loadedScope.current = scope;
          if (direction === 'older' && bound) {
            completedOlderPage.current = { scope, bound };
          }
          dispatch({ type: 'loaded', results, direction });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          dispatch({
            type: 'failed',
            message: messageForError(error, '投稿を読み込めませんでした。'),
            phase,
          });
        }
      } finally {
        if (active.current?.controller === controller) active.current = null;
      }
    },
    [cancel, scope, updates],
  );

  useFocusEffect(
    useCallback(() => {
      if (loadedScope.current !== scope) void read('initial', 'start');
      return () => {
        if (!active.current) return;
        cancel();
        dispatch({ type: 'cancel' });
      };
    }, [cancel, read, scope]),
  );

  function prepend(post: Post) {
    cancel();
    dispatch({ type: 'prepend', post });
  }

  function setLiked(id: number, liked: boolean) {
    const post = posts.find((item) => item.id === id);
    if (post) updates.setLiked(post, liked);
  }

  function refresh() {
    if (page.newestCursor) {
      void read('refresh', 'newer', page.newestCursor);
    } else {
      void read('refresh', 'start');
    }
  }

  function loadMore() {
    if (page.phase !== 'idle' || page.problem || !page.nextCursor) return;
    const completed = completedOlderPage.current;
    if (completed?.scope === scope && completed.bound.id === page.nextCursor.id)
      return;
    void read('more', 'older', page.nextCursor);
  }

  function retry() {
    if (page.problem?.phase === 'more' && page.nextCursor) {
      void read('more', 'older', page.nextCursor);
    } else {
      refresh();
    }
  }

  return {
    page: { ...page, posts },
    refresh,
    loadMore,
    retry,
    prepend,
    remove: updates.remove,
    setLiked,
  };
}
