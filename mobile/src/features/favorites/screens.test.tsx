// @vitest-environment jsdom
import React, { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, type Spot } from '@/api';

import { SpotDetailScreen } from '../detail/SpotDetailScreen';
import { DiscoverScreen } from '../discover/DiscoverScreen';
import { FavoriteProvider } from './index';

const session = vi.hoisted(() => ({ status: 'ready', token: 'session' }));
vi.mock('@/session', () => ({
  useSession: () => session,
}));
const focus = vi.hoisted(() => ({ search: true }));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    useFocusEffect(effect: () => () => void) {
      const focused = focus.search;
      useEffect(() => (focused ? effect() : undefined), [effect, focused]);
    },
  };
});
vi.mock('react-native', () => ({
  View: ({ children }: PropsWithChildren) => children,
  ScrollView: ({ children }: PropsWithChildren) => children,
  RefreshControl: () => null,
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock('lucide-react-native', () => ({
  Bookmark: () => null,
  ChevronLeft: () => null,
  ExternalLink: () => null,
  Map: () => null,
  MapPin: () => null,
  SquareParking: () => null,
}));
vi.mock('@/ui', () => {
  const content = ({ children }: PropsWithChildren) => children;
  return {
    Screen: content,
    Row: content,
    ThemedText: content,
    Card: content,
    Button: () => null,
    State: () => null,
    Chip: () => null,
    ScreenHeader: () => null,
    IconButton: ({
      label,
      disabled,
      onPress,
    }: {
      label: string;
      disabled?: boolean;
      onPress: () => void;
    }) => (
      <button disabled={disabled} onClick={onPress}>
        {label}
      </button>
    ),
    useTheme: () => ({ colors: {}, spacing: {} }),
  };
});
vi.mock('../feed', () => ({ SpotPosts: () => null }));
vi.mock('../photos/PlacePhoto', () => ({ PlacePhoto: () => null }));
vi.mock('../discover/SpotSearch', () => ({ SpotSearch: () => null }));
vi.mock('../discover/SpotCard', () => ({
  SpotCard: ({
    spot,
    onToggleSaved,
    saveBusy,
    saveError,
  }: {
    spot: Spot;
    onToggleSaved: () => void;
    saveBusy?: boolean;
    saveError?: string;
  }) => (
    <>
      <button disabled={saveBusy} onClick={onToggleSaved}>
        {spot.saved ? 'Unsave' : 'Save'}
      </button>
      {saveError && <p role="alert">{saveError}</p>}
    </>
  ),
}));

describe.each([false, true])(
  'favorite shared between detail and search (initially saved=%s)',
  (saved) => {
    const spot = {
      id: 1,
      name: 'Coast',
      category: 'viewpoint',
      region: 'Niigata',
      description: '',
      latitude: 37,
      longitude: 138,
      parking: null,
      illustration: null,
      created_at: '2026-01-01T00:00:00Z',
      saved,
      post_count: 0,
    } satisfies Spot;
    let root: Root;
    let container: HTMLDivElement;
    const action = saved ? 'Unsave' : 'Save';
    const detailAction = saved ? '保存を解除する' : 'スポットを保存する';
    const nextAction = saved ? 'Save' : 'Unsave';

    beforeEach(() => {
      session.token = 'session';
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      container = document.createElement('div');
      root = createRoot(container);
      vi.spyOn(api, 'listSpots').mockResolvedValue([spot]);
      vi.spyOn(api, 'getSpot').mockResolvedValue(spot);
    });
    afterEach(async () => {
      await act(() => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    async function render(view: 'search' | 'detail') {
      focus.search = view === 'search';
      await act(() =>
        root.render(
          <FavoriteProvider>
            <div hidden={view !== 'search'}>
              <DiscoverScreen
                onOpenSpot={vi.fn()}
                onOpenMap={vi.fn()}
                onRequireAccount={vi.fn()}
              />
            </div>
            {view === 'detail' && (
              <SpotDetailScreen
                id={1}
                onBack={vi.fn()}
                onOpenMap={vi.fn()}
                onRequireAccount={vi.fn()}
              />
            )}
          </FavoriteProvider>,
        ),
      );
    }

    function button(label: string) {
      const result = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === label,
      );
      if (!result) throw new Error('Missing button: ' + label);
      return result;
    }

    it('updates the reloaded card when a pending detail action finishes after returning', async () => {
      const pending = Promise.withResolvers<void>();
      vi.spyOn(api, 'setFavorite').mockReturnValue(pending.promise);
      await render('search');
      await render('detail');
      await act(() => button(detailAction).click());
      await render('search');
      expect(button(action).disabled).toBe(true);
      await act(() => pending.resolve());
      expect(button(nextAction).disabled).toBe(false);
    });

    it('isolates an in-flight update when switching accounts', async () => {
      const pending = Promise.withResolvers<void>();
      vi.spyOn(api, 'setFavorite').mockReturnValue(pending.promise);
      await render('search');
      await act(() => button(action).click());
      expect(button(action).disabled).toBe(true);
      session.token = 'other-session';
      await render('search');
      expect(button(action).disabled).toBe(false);
      await act(() => pending.resolve());
      expect(button(action).disabled).toBe(false);
    });

    it('clears the stale card error when retrying from detail', async () => {
      vi.spyOn(api, 'setFavorite')
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(undefined);
      await render('search');
      await act(() => button(action).click());
      expect(container.querySelector('[role="alert"]')).not.toBeNull();
      await render('detail');
      await act(() => button(detailAction).click());
      vi.mocked(api.listSpots).mockResolvedValue([{ ...spot, saved: !saved }]);
      await render('search');
      expect(button(nextAction).disabled).toBe(false);
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });
  },
);
