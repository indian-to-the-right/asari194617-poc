import { describe, expect, it, vi } from 'vitest';

import type { Post } from '@/api';

import {
  collectNewerPosts,
  initialPage,
  pageSize,
  updatePostPage,
} from './postPage';

function post(id: number, fields: Partial<Post> = {}): Post {
  return {
    id,
    body: '海沿いを走りました。',
    author: { id: 1, username: 'rider', display_name: 'ライダー' },
    spot: null,
    created_at: '2026-12-26T03:00:00.123456Z',
    like_count: 0,
    liked: false,
    ...fields,
  };
}

function postsStartingAt(id: number) {
  return Array.from({ length: pageSize }, (_, index) => post(id - index));
}

const firstResult = postsStartingAt(2 * pageSize);

function loadedFirstPage() {
  return updatePostPage(initialPage, {
    type: 'loaded',
    results: firstResult,
    direction: 'start',
  });
}

describe('feed pages', () => {
  it('retains loaded pages when the rider leaves during a load', () => {
    const first = loadedFirstPage();
    const loadingMore = updatePostPage(first, { type: 'load', phase: 'more' });
    expect(loadingMore.phase).toBe('more');
    expect(updatePostPage(loadingMore, { type: 'cancel' })).toEqual(first);
  });

  it('appends older cards and stops after a short page', () => {
    const first = loadedFirstPage();
    expect(first.nextCursor).toEqual({
      id: pageSize + 1,
      created_at: firstResult[0].created_at,
    });

    const secondResult = postsStartingAt(pageSize + 1);
    const second = updatePostPage(first, {
      type: 'loaded',
      results: secondResult,
      direction: 'older',
    });
    expect(second.posts).toEqual([...firstResult, ...secondResult.slice(1)]);
    expect(second.nextCursor?.id).toBe(2);

    const last = updatePostPage(second, {
      type: 'loaded',
      results: [post(1)],
      direction: 'older',
    });
    expect(last.posts.at(-1)?.id).toBe(1);
    expect(last.nextCursor).toBeNull();
    expect(last.newestCursor?.id).toBe(2 * pageSize);
  });

  it('keeps earlier cards and the older-page cursor while prepending only new cards', () => {
    const first = loadedFirstPage();
    const refreshed = updatePostPage(first, {
      type: 'loaded',
      direction: 'newer',
      results: [post(42), post(41)],
    });
    expect(refreshed.posts).toEqual([post(42), post(41), ...firstResult]);
    expect(refreshed.nextCursor).toBe(first.nextCursor);
    expect(refreshed.newestCursor?.id).toBe(42);
    expect(
      updatePostPage(refreshed, {
        type: 'loaded',
        direction: 'newer',
        results: [],
      }),
    ).toEqual(refreshed);
  });

  it('keeps the previous page and the retry direction when loading fails', () => {
    const first = loadedFirstPage();
    const loading = updatePostPage(first, { type: 'load', phase: 'more' });
    const failed = updatePostPage(loading, {
      type: 'failed',
      message: '接続できませんでした。',
      phase: 'more',
    });
    expect(failed).toMatchObject({
      posts: firstResult,
      phase: 'idle',
      problem: { phase: 'more' },
    });
    expect(failed.nextCursor).toBe(first.nextCursor);

    const retrying = updatePostPage(failed, { type: 'load', phase: 'more' });
    expect(retrying.problem).toBeNull();
    const successful = updatePostPage(retrying, {
      type: 'loaded',
      results: [],
      direction: 'older',
    });
    expect(successful).toMatchObject({
      posts: firstResult,
      nextCursor: null,
      phase: 'idle',
      problem: null,
    });
  });

  it('keeps server cursors after local insertion or the deletion of an anchor post', () => {
    const first = loadedFirstPage();
    const local = post(42);
    const created = updatePostPage(first, { type: 'prepend', post: local });
    expect(created.posts[0]).toEqual(local);
    expect(created.nextCursor).toBe(first.nextCursor);
    expect(created.newestCursor).toBe(first.newestCursor);

    const deleted = updatePostPage(created, {
      type: 'remove',
      id: first.nextCursor!.id,
    });
    expect(deleted.nextCursor).toBe(first.nextCursor);

    const backfilled = updatePostPage(deleted, {
      type: 'loaded',
      direction: 'newer',
      results: [local, post(41)],
    });
    expect(backfilled.posts.slice(0, 2)).toEqual([local, post(41)]);
    expect(
      backfilled.posts.filter((entry) => entry.id === local.id),
    ).toHaveLength(1);
  });

  it('changes the count only when the signed-in rider changes their reaction', () => {
    const first = loadedFirstPage();
    const id = first.posts[0].id;
    const like = { type: 'like', id, liked: true } as const;
    const liked = updatePostPage(first, like);
    expect(liked.posts[0]).toMatchObject({ liked: true, like_count: 1 });
    expect(liked.posts[1]).toBe(first.posts[1]);
    expect(updatePostPage(liked, like)).toEqual(liked);

    const unliked = updatePostPage(liked, { ...like, liked: false });
    expect(unliked).toEqual(first);
  });
});

describe('pulling for new posts', () => {
  it('requests every new page between the old head and the first response', async () => {
    const anchor = post(50);
    const first = postsStartingAt(71);
    const last = post(51);
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce([last]);

    await expect(collectNewerPosts(anchor, fetchPage)).resolves.toEqual([
      ...first,
      last,
    ]);
    expect(fetchPage).toHaveBeenNthCalledWith(1, {
      limit: pageSize,
      after_id: anchor.id,
      after_created_at: anchor.created_at,
    });
    expect(fetchPage).toHaveBeenNthCalledWith(2, {
      limit: pageSize,
      after_id: anchor.id,
      after_created_at: anchor.created_at,
      before_id: 52,
      before_created_at: first[0].created_at,
    });
  });

  it('stops rather than re-requesting the same full page indefinitely', async () => {
    const fetchPage = vi.fn().mockResolvedValue(postsStartingAt(71));
    await expect(collectNewerPosts(post(50), fetchPage)).rejects.toThrow(
      'cursor did not advance',
    );
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});
