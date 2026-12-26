import type { Post, PostFilters } from '@/api';

export const pageSize = 20;

export type LoadPhase = 'initial' | 'refresh' | 'more';
export type PageDirection = 'start' | 'older' | 'newer';
export type PostCursor = Pick<Post, 'id' | 'created_at'>;

type PostPage = {
  posts: Post[];
  nextCursor: PostCursor | null;
  newestCursor: PostCursor | null;
  phase: 'idle' | LoadPhase;
  problem: { message: string; phase: LoadPhase } | null;
};

type PageAction =
  | { type: 'load'; phase: LoadPhase }
  | { type: 'cancel' }
  | { type: 'loaded'; results: Post[]; direction: PageDirection }
  | { type: 'failed'; message: string; phase: LoadPhase }
  | { type: 'prepend'; post: Post }
  | { type: 'remove'; id: number }
  | { type: 'like'; id: number; liked: boolean };

export const initialPage: PostPage = {
  posts: [],
  nextCursor: null,
  newestCursor: null,
  phase: 'initial',
  problem: null,
};

function cursor(post: Post | undefined): PostCursor | null {
  return post ? { id: post.id, created_at: post.created_at } : null;
}

export function before(bound: PostCursor): PostFilters {
  return { before_id: bound.id, before_created_at: bound.created_at };
}

export async function collectNewerPosts(
  newest: PostCursor,
  fetchPage: (filters: PostFilters) => Promise<Post[]>,
): Promise<Post[]> {
  const results: Post[] = [];
  const newer: PostFilters = {
    limit: pageSize,
    after_id: newest.id,
    after_created_at: newest.created_at,
  };
  let filters = newer;

  while (true) {
    const batch = await fetchPage(filters);
    results.push(...batch);
    const last = batch.at(-1);
    if (batch.length < pageSize || !last) return results;
    if (
      last.id === filters.before_id &&
      last.created_at === filters.before_created_at
    ) {
      throw new Error('The post cursor did not advance');
    }
    filters = { ...newer, ...before(last) };
  }
}

export function updatePostPage(page: PostPage, action: PageAction): PostPage {
  switch (action.type) {
    case 'load':
      return { ...page, phase: action.phase, problem: null };
    case 'cancel':
      return { ...page, phase: 'idle' };
    case 'loaded': {
      const { direction, results } = action;
      const idle = { phase: 'idle', problem: null } as const;
      if (direction === 'newer') {
        const fetched = new Set(results.map((post) => post.id));
        return {
          ...page,
          ...idle,
          posts: [
            ...results,
            ...page.posts.filter((post) => !fetched.has(post.id)),
          ],
          newestCursor: cursor(results[0]) ?? page.newestCursor,
        };
      }
      const nextCursor =
        results.length === pageSize ? cursor(results.at(-1)) : null;
      if (direction === 'start') {
        return {
          ...idle,
          posts: results,
          nextCursor,
          newestCursor: cursor(results[0]),
        };
      }
      const seen = new Set(page.posts.map((post) => post.id));
      return {
        ...page,
        ...idle,
        posts: [...page.posts, ...results.filter((post) => !seen.has(post.id))],
        nextCursor,
      };
    }
    case 'failed':
      return {
        ...page,
        phase: 'idle',
        problem: { message: action.message, phase: action.phase },
      };
    case 'prepend':
      return {
        ...page,
        phase: 'idle',
        posts: [
          action.post,
          ...page.posts.filter((post) => post.id !== action.post.id),
        ],
      };
    case 'remove':
      return {
        ...page,
        phase: 'idle',
        posts: page.posts.filter((post) => post.id !== action.id),
      };
    case 'like':
      return {
        ...page,
        phase: 'idle',
        posts: page.posts.map((post) =>
          post.id === action.id && post.liked !== action.liked
            ? {
                ...post,
                liked: action.liked,
                like_count: Math.max(
                  0,
                  post.like_count + (action.liked ? 1 : -1),
                ),
              }
            : post,
        ),
      };
  }
}
