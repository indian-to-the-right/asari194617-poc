// @vitest-environment jsdom
import React, { act, type PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { api, type Post } from '@/api';

import { FeedScreen } from './index';

const location = vi.hoisted(() => ({
  snapshot: vi.fn(),
  requestLocation: vi.fn(async () => {}),
  stopLocation: vi.fn(),
}));

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: PropsWithChildren) => children,
}));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    useIsFocused: () => true,
    useFocusEffect: (effect: React.EffectCallback) =>
      useEffect(effect, [effect]),
  };
});
vi.mock('expo-glass-effect', () => ({
  GlassView: () => null,
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('lucide-react-native', () => ({ Pencil: () => null }));
vi.mock('@/features/location', async () => ({
  ...(await import('../location/nearby')),
  useRiderLocation: location.snapshot,
}));
vi.mock('@/features/onboarding', () => ({
  GuideAnchor: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@/session', () => ({
  useSession: () => ({ status: 'guest', token: null, user: null }),
}));
vi.mock('./DraftProvider', () => ({
  useDraftRecovery: () => ({ draft: null }),
}));
vi.mock('./PostCard', () => ({
  PostCard: ({ post }: { post: Post }) => <p>{post.body}</p>,
}));
vi.mock('./PostDialog', () => ({ PostDialog: () => null }));
vi.mock('./NearbySpots', () => ({
  NearbySpots: () => <p>近くのスポット</p>,
}));

function post(id: number, body: string): Post {
  return {
    id,
    body,
    author: { id: 1, username: 'rider', display_name: 'Rider' },
    spot: null,
    created_at: '2026-01-01T00:00:00Z',
    like_count: 0,
    liked: false,
  };
}

it('shows the permission action in a populated timeline and uses the location once available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const list = vi
    .spyOn(api, 'listPosts')
    .mockResolvedValueOnce([post(1, '一般の投稿')])
    .mockResolvedValueOnce([post(2, '周辺の投稿')]);
  const baseLocation = {
    requestLocation: location.requestLocation,
    stopLocation: location.stopLocation,
  };
  location.snapshot.mockReturnValue({
    ...baseLocation,
    status: 'idle',
    coordinates: null,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <FeedScreen onOpenSpot={() => {}} onRequireAccount={() => {}} />,
      ),
    );

  function action(label: string) {
    const element = container.querySelector<HTMLElement>(
      `[aria-label="${label}"]`,
    );
    if (!element) throw new Error(`Action missing: ${label}`);
    return element;
  }

  try {
    await render();
    expect(container.textContent).toContain('一般の投稿');

    await act(() => action('近く').click());
    expect(container.textContent).not.toContain('一般の投稿');
    expect(container.textContent).toContain('位置情報を許可すると');
    expect(list).toHaveBeenCalledTimes(1);
    await act(() => action('現在地を使う').click());
    expect(location.requestLocation).toHaveBeenCalledOnce();

    location.snapshot.mockReturnValue({
      ...baseLocation,
      status: 'active',
      coordinates: { latitude: 37.922, longitude: 139.041 },
    });
    await render();
    expect(list.mock.calls[1]?.[0]).toMatchObject({
      near_latitude: 37.92,
      near_longitude: 139.04,
      radius_km: 30,
    });
    expect(container.textContent).toContain('周辺の投稿');
    expect(container.textContent).toContain('近くのスポット');
    expect(container.textContent).not.toContain('現在地を使う');
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
