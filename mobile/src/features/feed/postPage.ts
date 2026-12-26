import type { Post } from '@/api';

export const pageSize = 20;

export type LoadPhase = 'initial' | 'refresh' | 'more';

type PostPage = {
  posts: Post[];
  nextOffset: number | null;
  phase: 'idle' | LoadPhase;
  problem: { message: string; offset: number } | null;
};

type PageAction =
  | { type: 'load'; phase: LoadPhase }
  | { type: 'cancel' }
  | { type: 'loaded'; results: Post[]; offset: number }
  | { type: 'failed'; message: string; offset: number }
  | { type: 'prepend'; post: Post }
  | { type: 'remove'; id: number }
  | { type: 'like'; id: number; liked: boolean };

export const initialPage: PostPage = {
  posts: [],
  nextOffset: null,
  phase: 'initial',
  problem: null,
};

export function updatePostPage(page: PostPage, action: PageAction): PostPage {
  switch (action.type) {
    case 'load':
      return { ...page, phase: action.phase, problem: null };
    case 'cancel':
      return { ...page, phase: 'idle' };
    case 'loaded': {
      const { offset, results } = action;
      // New posts can move a card across the last offset since the previous page.
      const seen = new Set(page.posts.map((post) => post.id));
      return {
        posts:
          offset === 0
            ? results
            : [...page.posts, ...results.filter((post) => !seen.has(post.id))],
        nextOffset:
          results.length === pageSize ? offset + results.length : null,
        phase: 'idle',
        problem: null,
      };
    }
    case 'failed':
      return {
        ...page,
        phase: 'idle',
        problem: { message: action.message, offset: action.offset },
      };
    case 'prepend': {
      const remaining = page.posts.filter((post) => post.id !== action.post.id);
      return {
        ...page,
        posts: [action.post, ...remaining],
        phase: 'idle',
        nextOffset:
          page.nextOffset !== null && remaining.length === page.posts.length
            ? page.nextOffset + 1
            : page.nextOffset,
      };
    }
    case 'remove': {
      const posts = page.posts.filter((post) => post.id !== action.id);
      return {
        ...page,
        posts,
        phase: 'idle',
        nextOffset:
          page.nextOffset !== null && posts.length < page.posts.length
            ? page.nextOffset - 1
            : page.nextOffset,
      };
    }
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
