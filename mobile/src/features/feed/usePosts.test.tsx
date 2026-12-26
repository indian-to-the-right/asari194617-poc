// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, type Post } from '@/api';

import { usePosts } from './usePosts';

const appState = vi.hoisted(() => ({ currentState: 'active' }));

vi.mock('react-native', () => ({ AppState: appState }));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    useFocusEffect: (effect: React.EffectCallback) =>
      useEffect(effect, [effect]),
  };
});

type Options = NonNullable<Parameters<typeof usePosts>[3]>;
const nearNiigata = {
  near_latitude: 37.9,
  near_longitude: 139.04,
  radius_km: 30,
};
const nearSendai = {
  near_latitude: 38.27,
  near_longitude: 140.87,
  radius_km: 30,
};

function post(id: number): Post {
  return {
    id,
    body: `Post ${id}`,
    author: { id: 1, username: 'rider', display_name: 'Rider' },
    spot: null,
    created_at: '2026-01-01T00:00:00Z',
    like_count: 0,
    liked: false,
  };
}

function TimelineProbe(options: Options) {
  const { page } = usePosts(undefined, null, false, options);
  return (
    <ul>
      {page.posts.map(({ id, body }) => (
        <li key={id}>{body}</li>
      ))}
    </ul>
  );
}

describe('nearby feed requests', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    appState.currentState = 'active';
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(options: Options) {
    await act(() => root.render(<TimelineProbe {...options} />));
  }

  it('aborts stale area requests and only shows posts for the active area', async () => {
    const earlier = Promise.withResolvers<Post[]>();
    const latest = Promise.withResolvers<Post[]>();
    const list = vi
      .spyOn(api, 'listPosts')
      .mockResolvedValueOnce([post(0)])
      .mockReturnValueOnce(earlier.promise)
      .mockReturnValueOnce(latest.promise);

    await render({ active: false });
    expect(list).not.toHaveBeenCalled();
    await render({});
    expect(container.querySelector('ul')?.textContent).toBe('Post 0');
    await render({ nearby: nearNiigata });
    expect(container.querySelector('ul')?.textContent).toBe('');
    await render({ nearby: nearSendai });

    expect(list.mock.calls[1]?.[2]?.aborted).toBe(true);
    expect(list.mock.calls[2]?.[0]).toMatchObject(nearSendai);
    expect(list.mock.calls[2]?.[0]?.before_id).toBeUndefined();
    await act(() => latest.resolve([post(2)]));
    await act(() => earlier.resolve([post(1)]));

    expect(container.querySelector('ul')?.textContent).toBe('Post 2');
  });

  it('prepends new posts only while the nearby feed is visible and foregrounded', async () => {
    vi.useFakeTimers();
    const list = vi.spyOn(api, 'listPosts').mockResolvedValueOnce([post(2)]);
    list.mockResolvedValue([post(3)]);

    await render({ nearby: nearNiigata });
    expect(container.querySelector('ul')?.textContent).toBe('Post 2');

    appState.currentState = 'background';
    await act(() => vi.advanceTimersByTimeAsync(25_000));
    expect(list).toHaveBeenCalledTimes(1);

    appState.currentState = 'active';
    await act(() => vi.advanceTimersByTimeAsync(25_000));
    expect(list.mock.calls[1]?.[0]).toMatchObject({
      ...nearNiigata,
      after_id: 2,
    });
    expect(container.querySelector('ul')?.textContent).toBe('Post 3Post 2');

    await render({ active: false, nearby: nearNiigata });
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    expect(list).toHaveBeenCalledTimes(2);
  });
});
