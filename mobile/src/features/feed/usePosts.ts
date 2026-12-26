import { useFocusEffect } from 'expo-router';
import {
  useCallback,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';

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

type NearbyPosts = Required<
  Pick<PostFilters, 'near_latitude' | 'near_longitude' | 'radius_km'>
>;
type Scope = {
  spotId?: number;
  token: string | null;
  located: boolean;
} & Partial<NearbyPosts>;
type ScopedPage = { scope: Scope | null; page: typeof initialPage };

const nearbyRefreshInterval = 25_000;

function updateScope(
  previous: ScopedPage,
  event: { scope: Scope; action: Parameters<typeof updatePostPage>[1] },
): ScopedPage {
  return {
    scope: event.scope,
    page: updatePostPage(
      previous.scope === event.scope ? previous.page : initialPage,
      event.action,
    ),
  };
}

export function usePosts(
  spotId: number | undefined,
  token: string | null,
  located = false,
  {
    active: enabled = true,
    nearby,
  }: { active?: boolean; nearby?: NearbyPosts } = {},
) {
  const latitude = nearby?.near_latitude;
  const longitude = nearby?.near_longitude;
  const radius = nearby?.radius_km;
  const scope = useMemo<Scope>(
    () => ({
      spotId,
      token,
      located,
      near_latitude: latitude,
      near_longitude: longitude,
      radius_km: radius,
    }),
    [spotId, token, located, latitude, longitude, radius],
  );
  const [scoped, dispatch] = useReducer(updateScope, {
    scope: null,
    page: initialPage,
  });
  const page = scoped.scope === scope ? scoped.page : initialPage;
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
  const loadedScope = useRef<typeof scope | null>(null);
  const focusedScope = useRef<Scope | null>(null);
  const completedOlderPage = useRef<{
    scope: typeof scope;
    bound: PostCursor;
  } | null>(null);
  const active = useRef<{
    controller: AbortController;
    phase: LoadPhase;
    silent: boolean;
  } | null>(null);
  const cancel = useCallback(() => {
    active.current?.controller.abort();
    active.current = null;
  }, []);

  const read = useCallback(
    async (
      phase: LoadPhase,
      direction: PageDirection,
      bound?: PostCursor,
      silent = false,
    ) => {
      if (!enabled || focusedScope.current !== scope) return;
      if (
        active.current &&
        (silent ||
          (!active.current.silent &&
            (phase !== 'refresh' || active.current.phase === 'refresh')))
      )
        return;
      cancel();
      const controller = new AbortController();
      const atStart = updates.getSnapshot();
      active.current = { controller, phase, silent };
      if (!silent) dispatch({ scope, action: { type: 'load', phase } });

      function fetchPage(filters: PostFilters) {
        return api.listPosts(
          {
            spot_id: scope.spotId,
            located: scope.located || undefined,
            near_latitude: scope.near_latitude,
            near_longitude: scope.near_longitude,
            radius_km: scope.radius_km,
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
          dispatch({ scope, action: { type: 'loaded', results, direction } });
        }
      } catch (error) {
        if (!controller.signal.aborted && !silent) {
          dispatch({
            scope,
            action: {
              type: 'failed',
              message: messageForError(error, '投稿を読み込めませんでした。'),
              phase,
            },
          });
        }
      } finally {
        if (active.current?.controller === controller) active.current = null;
      }
    },
    [cancel, enabled, scope, updates],
  );

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      focusedScope.current = scope;
      if (loadedScope.current !== scope) void read('initial', 'start');
      return () => {
        focusedScope.current = null;
        if (!active.current) return;
        cancel();
        dispatch({ scope, action: { type: 'cancel' } });
      };
    }, [cancel, enabled, read, scope]),
  );

  const refresh = useCallback(() => {
    if (page.newestCursor) {
      void read('refresh', 'newer', page.newestCursor);
    } else {
      void read('refresh', 'start');
    }
  }, [page.newestCursor, read]);

  useFocusEffect(
    useCallback(() => {
      if (!enabled || latitude === undefined || page.phase !== 'idle') return;
      const timer = setInterval(() => {
        if (AppState.currentState !== 'active') return;
        const cursor = page.newestCursor;
        void read(
          'refresh',
          cursor ? 'newer' : 'start',
          cursor ?? undefined,
          true,
        );
      }, nearbyRefreshInterval);
      return () => clearInterval(timer);
    }, [enabled, latitude, page.newestCursor, page.phase, read]),
  );

  function prepend(post: Post) {
    if (focusedScope.current !== scope) return;
    cancel();
    dispatch({ scope, action: { type: 'prepend', post } });
  }

  function setLiked(id: number, liked: boolean) {
    const post = posts.find((item) => item.id === id);
    if (post) updates.setLiked(post, liked);
  }

  function loadMore() {
    if (page.phase !== 'idle' || page.problem || !page.nextCursor) return;
    const completed = completedOlderPage.current;
    if (completed?.scope === scope && completed.bound.id === page.nextCursor.id)
      return;
    void read('more', 'older', page.nextCursor);
  }

  const retry = useCallback(() => {
    if (page.problem?.phase === 'more' && page.nextCursor) {
      void read('more', 'older', page.nextCursor);
    } else {
      refresh();
    }
  }, [page.nextCursor, page.problem, read, refresh]);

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
