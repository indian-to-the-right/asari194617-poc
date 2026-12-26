import { describe, expect, it } from 'vitest';

import type { Post } from '@/api';

import { initialPage, pageSize, updatePostPage } from './postPage';

function post(id: number, fields: Partial<Post> = {}): Post {
  return {
    id,
    body: '海沿いを走りました。',
    author: { id: 1, username: 'rider', display_name: 'ライダー' },
    spot: null,
    created_at: '2026-12-26T03:00:00Z',
    like_count: 0,
    liked: false,
    ...fields,
  };
}

const firstResult = Array.from({ length: pageSize }, (_, index) =>
  post(2 * pageSize - index),
);

function loadedFirstPage() {
  return updatePostPage(initialPage, {
    type: 'loaded',
    results: firstResult,
    offset: 0,
  });
}

describe('feed pages', () => {
  it('retains loaded pages when the rider leaves during a load', () => {
    const first = loadedFirstPage();
    const loadingMore = updatePostPage(first, { type: 'load', phase: 'more' });
    expect(loadingMore.phase).toBe('more');
    expect(updatePostPage(loadingMore, { type: 'cancel' })).toEqual(first);
  });

  it('keeps a single copy when a new post shifts the page boundary', () => {
    const first = loadedFirstPage();
    expect(first.nextOffset).toBe(pageSize);
    const secondResult = Array.from({ length: pageSize }, (_, index) =>
      post(pageSize + 1 - index),
    );
    const second = updatePostPage(first, {
      type: 'loaded',
      results: secondResult,
      offset: pageSize,
    });
    expect(second.posts).toEqual([...firstResult, ...secondResult.slice(1)]);
    expect(second.nextOffset).toBe(2 * pageSize);

    const last = updatePostPage(second, {
      type: 'loaded',
      results: [post(1)],
      offset: 2 * pageSize,
    });
    expect(last.posts.at(-1)?.id).toBe(1);
    expect(last.nextOffset).toBeNull();
  });

  it('retains visible cards after a failed refresh and replaces them on retry', () => {
    const first = loadedFirstPage();
    const refreshing = updatePostPage(first, {
      type: 'load',
      phase: 'refresh',
    });
    expect(refreshing).toMatchObject({ posts: firstResult, phase: 'refresh' });

    const failed = updatePostPage(refreshing, {
      type: 'failed',
      message: '接続できませんでした。',
      offset: 0,
    });
    expect(failed).toMatchObject({
      posts: firstResult,
      phase: 'idle',
      problem: { offset: 0 },
    });

    const retrying = updatePostPage(failed, { type: 'load', phase: 'refresh' });
    expect(retrying.problem).toBeNull();
    const successful = updatePostPage(retrying, {
      type: 'loaded',
      results: [],
      offset: 0,
    });
    expect(successful).toEqual({
      posts: [],
      nextOffset: null,
      phase: 'idle',
      problem: null,
    });
  });

  it('advances the offset after inserting a post and reverses it after deletion', () => {
    const first = loadedFirstPage();
    const createdId = 2 * pageSize + 1;
    const created = updatePostPage(first, {
      type: 'prepend',
      post: post(createdId),
    });
    expect(created.posts[0].id).toBe(createdId);
    expect(created.nextOffset).toBe(pageSize + 1);

    const duplicate = updatePostPage(created, {
      type: 'prepend',
      post: post(createdId, { body: '夕方に海沿いを走りました。' }),
    });
    expect(duplicate.posts).toHaveLength(pageSize + 1);
    expect(duplicate.nextOffset).toBe(pageSize + 1);
    const removed = updatePostPage(duplicate, {
      type: 'remove',
      id: createdId,
    });
    expect(removed).toEqual(first);

    const missing = updatePostPage(removed, {
      type: 'remove',
      id: createdId,
    });
    expect(missing).toEqual(first);
  });

  it('keeps a finished result finished after posting and deleting', () => {
    const empty = updatePostPage(initialPage, {
      type: 'loaded',
      results: [],
      offset: 0,
    });
    const created = updatePostPage(empty, { type: 'prepend', post: post(1) });
    expect(created.nextOffset).toBeNull();
    const deleted = updatePostPage(created, { type: 'remove', id: 1 });
    expect(deleted).toEqual(empty);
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
