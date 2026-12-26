// @vitest-environment jsdom
import React, { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, type Spot } from '@/api';

import { SavedScreen } from '../account/SavedScreen';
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
  Keyboard: { dismiss: vi.fn() },
  useColorScheme: () => 'light',
  View: ({ children }: PropsWithChildren) => children,
  ScrollView: ({
    children,
    contentInsetAdjustmentBehavior,
  }: PropsWithChildren<{ contentInsetAdjustmentBehavior?: string }>) => (
    <div data-inset-behavior={contentInsetAdjustmentBehavior}>{children}</div>
  ),
  RefreshControl: () => null,
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: PropsWithChildren) => children,
}));
vi.mock('lucide-react-native', () => ({
  RefreshCw: () => null,
  Bookmark: () => null,
  ChevronLeft: () => null,
  ExternalLink: () => null,
  Map: () => null,
  MapPin: () => null,
  SquareParking: () => null,
}));
vi.mock('@/ui', async () => {
  const { Screen } = await import('../../ui/layout');
  const content = ({ children }: PropsWithChildren) => children;
  return {
    Screen,
    Row: content,
    ThemedText: content,
    Card: content,
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <button onClick={onPress}>{label}</button>
    ),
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
    onOpen,
    onToggleSaved,
    saveBusy,
    saveError,
  }: {
    spot: Spot;
    onOpen: () => void;
    onToggleSaved: () => void;
    saveBusy?: boolean;
    saveError?: string;
  }) => (
    <>
      <button data-spot={spot.id} data-posts={spot.post_count} onClick={onOpen}>
        Open {spot.id}
      </button>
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

    async function render(
      view: 'search' | 'detail',
      savedList = false,
      id = 1,
    ) {
      focus.search = view === 'search';
      await act(() =>
        root.render(
          <FavoriteProvider>
            <div hidden={view !== 'search'}>
              {savedList ? (
                <SavedScreen onOpenSpot={vi.fn()} onRequireAccount={vi.fn()} />
              ) : (
                <DiscoverScreen
                  onOpenSpot={vi.fn()}
                  onOpenMap={vi.fn()}
                  onRequireAccount={vi.fn()}
                />
              )}
            </div>
            {view === 'detail' && (
              <SpotDetailScreen
                id={id}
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

    it('preserves loaded rows and the cursor across a detail round trip', async () => {
      const size = saved ? 20 : 16;
      const pages = saved ? 2 : 7;
      const last = 201 - size * pages;
      const rows = Array.from({ length: 200 }, (_, i) => ({
        ...spot,
        id: 200 - i,
      }));
      const list = vi
        .mocked(api.listSpots)
        .mockImplementation(async (query) =>
          rows
            .filter((item) => item.id < (query?.before_id ?? 201))
            .slice(0, query?.limit),
        );
      const more = saved ? 'もっと見る' : 'さらに見る';
      const row = (id: number) =>
        container.querySelector('[data-spot="' + id + '"]');
      vi.spyOn(api, 'setFavorite').mockResolvedValue(undefined);
      vi.mocked(api.getSpot).mockResolvedValue({ ...spot, id: last });

      await render('search', saved);
      if (!saved) {
        expect(
          button(more).closest('[data-inset-behavior="always"]'),
        ).not.toBeNull();
      }
      for (let i = 1; i < pages; i++) await act(() => button(more).click());
      expect(container.querySelectorAll('[data-spot]')).toHaveLength(
        size * pages,
      );
      const anchor = row(last + 1);
      await act(() => button('Open ' + last).click());
      await render('detail', saved, last);
      await act(() => button(detailAction).click());
      vi.mocked(api.getSpot).mockResolvedValue({
        ...spot,
        id: last,
        saved: !saved,
        post_count: 3,
      });
      await render('search', saved);

      expect(list).toHaveBeenCalledTimes(pages);
      expect(row(last + 1)).toBe(anchor);
      expect(container.querySelectorAll('[data-spot]')).toHaveLength(
        size * pages - Number(saved),
      );
      if (saved) expect(row(last)).toBeNull();
      else expect(row(last)?.getAttribute('data-posts')).toBe('3');
      await act(() => button(more).click());
      expect(list.mock.calls.at(-1)?.[0]?.before_id).toBe(last);
      expect(row(last - 1)).not.toBeNull();
    });

    it('inserts a new favorite without resetting a multi-page saved list', async () => {
      const rows = Array.from({ length: 50 }, (_, i) => ({
        ...spot,
        id: 200 - i,
        saved: true,
      }));
      const list = vi
        .mocked(api.listSpots)
        .mockImplementation(async (query) =>
          rows
            .filter(
              (item) => item.id < (query?.before_id ?? 201) && item.id !== 199,
            )
            .slice(0, query?.limit),
        );
      const pending = Promise.withResolvers<void>();
      vi.spyOn(api, 'setFavorite').mockReturnValue(pending.promise);
      vi.mocked(api.getSpot).mockResolvedValue({
        ...spot,
        id: 199,
        saved: false,
      });
      await render('search', true);
      await act(() => button('もっと見る').click());
      await render('detail', true, 199);
      await act(() => button('スポットを保存する').click());
      if (saved) await act(() => pending.resolve());
      await render('search', true);
      if (!saved) await act(() => pending.resolve());

      const ids = Array.from(container.querySelectorAll('[data-spot]'), (row) =>
        row.getAttribute('data-spot'),
      );
      expect(ids).toHaveLength(41);
      expect(ids.slice(0, 3)).toEqual(['200', '199', '198']);
      expect(list).toHaveBeenCalledTimes(2);
      await act(() => button('もっと見る').click());
      expect(list.mock.calls.at(-1)?.[0]?.before_id).toBe(160);
      expect(container.querySelectorAll('[data-spot="199"]')).toHaveLength(1);
    });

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
