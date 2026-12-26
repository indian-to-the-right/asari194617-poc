// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, type Spot } from '@/api';

import { FavoriteProvider } from '../favorites';
import { useSpotSearch } from './useSpotSearch';

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    // The test screen remains focused until it is unmounted.
    useFocusEffect: (effect: React.EffectCallback) =>
      useEffect(effect, [effect]),
  };
});

const token = 'test-session';
vi.mock('@/session', () => ({ useSession: () => ({ token }) }));

function SearchProbe({ query }: { query: string }) {
  const search = useSpotSearch(query, undefined, token);
  return (
    <>
      <ul>
        {search.spots.map((spot) => (
          <li key={spot.id}>
            {spot.name}, {spot.saved ? 'saved' : 'unsaved'}
            <button onClick={() => void search.toggle(spot)}>
              Save {spot.name}
            </button>
          </li>
        ))}
      </ul>
      <button onClick={search.refresh}>Refresh</button>
      <button onClick={search.loadMore}>Load more</button>
      {search.error ? <p role="alert">{search.error}</p> : null}
    </>
  );
}

function spot(id: number, name = `Spot ${id}`): Spot {
  return {
    id,
    name,
    category: 'viewpoint',
    region: 'Niigata',
    description: '',
    latitude: 37,
    longitude: 138,
    parking: null,
    illustration: null,
    created_at: '2026-01-01T00:00:00Z',
    saved: false,
    post_count: 0,
  };
}

describe('useSpotSearch', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(query: string) {
    await act(() =>
      root.render(
        <FavoriteProvider>
          <SearchProbe query={query} />
        </FavoriteProvider>,
      ),
    );
  }

  async function click(label: string) {
    const button = Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === label,
    );
    if (!button) throw new Error(`Button missing: ${label}`);
    await act(() => button.click());
  }

  it.each(['response', 'error'] as const)(
    'keeps the current results when an aborted search returns a late %s',
    async (outcome) => {
      const earlier = Promise.withResolvers<Spot[]>();
      const latest = Promise.withResolvers<Spot[]>();
      const listSpots = vi
        .spyOn(api, 'listSpots')
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(latest.promise);

      await render('old query');
      await render('new query');

      expect(listSpots.mock.calls[0][2]?.aborted).toBe(true);
      expect(listSpots.mock.calls[1][0]?.q).toBe('new query');
      await act(() => latest.resolve([spot(2, 'Current result')]));
      if (outcome === 'response') {
        await act(() => earlier.resolve([spot(1, 'Stale result')]));
      } else {
        await act(() => earlier.reject(new Error('Stale error')));
      }

      expect(container.querySelector('ul')?.textContent).toContain(
        'Current result',
      );
      expect(container.querySelector('ul')?.textContent).not.toContain(
        'Stale result',
      );
      expect(container.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it('retains a save completed while a refresh is in flight', async () => {
    vi.spyOn(api, 'setFavorite').mockResolvedValue(undefined);
    const original = spot(1, 'Coast');
    const refresh = Promise.withResolvers<Spot[]>();
    vi.spyOn(api, 'listSpots')
      .mockResolvedValueOnce([original])
      .mockReturnValueOnce(refresh.promise);

    await render('');
    expect(container.querySelector('li')?.textContent).toContain(
      'Coast, unsaved',
    );
    await click('Refresh');
    await click('Save Coast');
    await act(() => refresh.resolve([original]));

    expect(container.querySelector('li')?.textContent).toContain(
      'Coast, saved',
    );
  });

  it('keeps the loaded page after a failed request and retries the same cursor', async () => {
    const listSpots = vi
      .spyOn(api, 'listSpots')
      .mockResolvedValueOnce(
        Array.from({ length: 16 }, (_, id) => spot(17 - id)),
      )
      .mockRejectedValueOnce(new Error('Search temporarily unavailable'))
      .mockResolvedValueOnce([spot(1)]);

    await render('');
    await click('Load more');
    expect(container.querySelectorAll('li')).toHaveLength(16);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await click('Load more');

    const nextPage = {
      q: '',
      category: undefined,
      limit: 16,
      before_id: 2,
      before_created_at: '2026-01-01T00:00:00Z',
    };
    expect(listSpots.mock.calls.slice(1).map(([query]) => query)).toEqual([
      nextPage,
      nextPage,
    ]);
    expect(container.querySelectorAll('li')).toHaveLength(17);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
