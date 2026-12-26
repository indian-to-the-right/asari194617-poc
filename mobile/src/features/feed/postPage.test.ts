import { describe, expect, it, vi } from 'vitest';

import type { Post } from '@/api';

import { postChangesFor, visiblePosts } from './postChanges';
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

  it('keeps server cursors after local insertion', () => {
    const first = loadedFirstPage();
    const local = post(42);
    const created = updatePostPage(first, { type: 'prepend', post: local });
    expect(created.posts[0]).toEqual(local);
    expect(created.nextCursor).toBe(first.nextCursor);
    expect(created.newestCursor).toBe(first.newestCursor);

    const backfilled = updatePostPage(created, {
      type: 'loaded',
      direction: 'newer',
      results: [local, post(41)],
    });
    expect(backfilled.posts.slice(0, 2)).toEqual([local, post(41)]);
    expect(
      backfilled.posts.filter((entry) => entry.id === local.id),
    ).toHaveLength(1);
  });
});

describe('confirmed changes across post lists', () => {
  function mount(token: string | null = 'rider') {
    const changes = postChangesFor(token);
    const notified = vi.fn();
    const unmount = changes.subscribe(notified);
    const visible = (page: typeof initialPage) =>
      visiblePosts(page.posts, changes.getSnapshot());
    return { ...changes, visible, notified, unmount };
  }

  it('keeps the timeline and map in sync after changing posts in detail and returning', () => {
    const timeline = mount();
    const map = mount();
    const first = loadedFirstPage();
    const older = postsStartingAt(pageSize + 1);
    const loaded = updatePostPage(first, {
      type: 'loaded',
      results: older,
      direction: 'older',
    });
    const anchor = loaded.nextCursor!;
    const before = timeline.visible(loaded);
    const detail = mount();
    const target = older[1];
    detail.setLiked(target, true);
    detail.remove(anchor.id);
    detail.unmount();

    for (const list of [timeline, map]) {
      const posts = list.visible(loaded);
      expect(list.notified).toHaveBeenCalledTimes(2);
      expect(posts).toHaveLength(before.length - 1);
      expect(posts[0]).toBe(before[0]);
      expect(posts[pageSize]).toMatchObject({
        id: target.id,
        liked: true,
        like_count: 1,
      });
      expect(posts.find((p) => p.id === anchor.id)).toBeUndefined();
    }
    expect(loaded.nextCursor).toBe(anchor);
    expect(loaded.newestCursor).toBe(first.newestCursor);

    // A late response may include the old vote and the deleted anchor.
    const refreshed = updatePostPage(loaded, {
      type: 'loaded',
      direction: 'newer',
      results: [post(41), target, post(anchor.id)],
    });
    const more = updatePostPage(refreshed, {
      type: 'loaded',
      direction: 'older',
      results: [post(anchor.id), target, post(1)],
    });
    const final = timeline.visible(more);
    expect(final.filter((entry) => entry.id === target.id)).toMatchObject([
      { liked: true, like_count: 1 },
    ]);
    expect(final.some((entry) => entry.id === anchor.id)).toBe(false);
    expect(final.at(-1)?.id).toBe(1);
    expect(more.nextCursor).toBeNull();
    timeline.unmount();
    map.unmount();
  });

  it('updates a vote only once and ignores a late like after deletion', () => {
    const first = loadedFirstPage();
    const list = mount();
    const detail = mount();
    const target = first.posts[0];
    detail.setLiked(target, true);
    list.setLiked(target, true);
    const liked = list.visible(first);
    expect(liked[0]).toMatchObject({ liked: true, like_count: 1 });
    expect(liked[1]).toBe(first.posts[1]);
    expect(list.notified).toHaveBeenCalledTimes(1);
    list.setLiked(liked[0], false);
    expect(detail.visible(first)).toEqual(first.posts);
    detail.remove(target.id);
    list.setLiked(target, true);
    expect(list.visible(first)).toEqual(first.posts.slice(1));
    detail.unmount();
    list.unmount();
  });

  it('accepts fresh counts without rolling back later local changes', () => {
    const list = mount();
    const detail = mount();
    const first = loadedFirstPage();
    const target = first.posts[0];
    const earlier = list.getSnapshot();
    detail.setLiked(target, true);
    const response = [post(target.id, { liked: true, like_count: 4 })];
    list.syncCounts(response, earlier);
    expect(detail.visible(first)[0].like_count).toBe(1);
    list.syncCounts([target], list.getSnapshot());
    expect(detail.visible(first)[0].liked).toBe(true);
    list.syncCounts(response, list.getSnapshot());
    expect(detail.visible(first)[0].like_count).toBe(4);
    detail.unmount();
    list.unmount();
  });

  it('isolates other sessions, guests and requests completing after logout', () => {
    const first = loadedFirstPage();
    const old = mount();
    const next = mount('another');
    const guest = mount(null);
    old.remove(first.posts[0].id);
    old.unmount();
    old.setLiked(first.posts[1], true);
    guest.remove(first.posts[1].id);
    const restored = mount();
    for (const list of [next, guest, restored]) {
      expect(list.visible(first)).toBe(first.posts);
      expect(list.notified).not.toHaveBeenCalled();
      list.unmount();
    }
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
