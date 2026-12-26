// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MapWorkspace } from './MapWorkspace';

const state = vi.hoisted(() => ({
  loc: vi.fn(),
  preview: vi.fn(),
}));

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-glass-effect', () => ({
  GlassView: () => null,
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('lucide-react-native', () => {
  const icon = () => null;
  return {
    ArrowLeft: icon,
    ChevronDown: icon,
    ChevronUp: icon,
    LocateFixed: icon,
    Maximize2: icon,
    Minimize2: icon,
  };
});
vi.mock('@/features/location', () => ({ useRiderLocation: state.loc }));
vi.mock('./MapPreview', () => ({
  canCenterMapOnLocation: () => true,
  MapPreview: (props: unknown) => {
    state.preview(props);
    return null;
  },
}));

describe('map workspace', () => {
  let container: HTMLDivElement;
  let root: Root;
  const point = { id: 12, name: '角田浜', latitude: 37.8, longitude: 138.8 };
  const requestLocation = vi.fn(async () => {});
  const stopLocation = vi.fn();
  const onRefresh = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    state.loc.mockReturnValue({
      status: 'idle',
      coordinates: null,
      requestLocation,
      stopLocation,
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function render(onExpand?: (selectedSpotId?: number) => void) {
    return act(() =>
      root.render(
        <MapWorkspace
          drawerTitle={point.name}
          selectedSpot={point}
          spots={[point]}
          onSelect={() => {}}
          onExpand={onExpand}
          onRefresh={onRefresh}
          refreshing={false}
        >
          <span>スポットの情報</span>
        </MapWorkspace>,
      ),
    );
  }

  function action(label: string) {
    const element = container.querySelector<HTMLElement>(
      `[aria-label="${label}"]`,
    );
    if (!element) throw new Error(`Action missing: ${label}`);
    return element;
  }

  it('expands and refreshes the drawer, then hides it in local full screen', async () => {
    await render();
    const drawer = action('角田浜。地図の情報を開く');
    expect(drawer.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('スポットの情報');
    await act(() => drawer.click());
    expect(
      action('角田浜。地図の情報を閉じる').getAttribute('aria-expanded'),
    ).toBe('true');
    expect(container.textContent).toContain('スポットの情報');

    const scroller = container.querySelector('[aria-busy="false"]');
    if (!scroller) throw new Error('Refreshable drawer missing');
    await act(() =>
      scroller.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
      ),
    );
    expect(onRefresh).toHaveBeenCalledOnce();

    await act(() => action('地図を全画面にする').click());
    expect(container.textContent).not.toContain('スポットの情報');
    await act(() => action('地図の全画面表示を閉じる').click());
    expect(container.textContent).toContain('スポットの情報');
  });

  it('opens the embedded full-screen route with the selected spot', async () => {
    const expand = vi.fn();
    await render(expand);
    await act(() => action('地図を全画面にする').click());
    expect(expand).toHaveBeenCalledExactlyOnceWith(point.id);
  });

  it('opens and closes the drawer by dragging its pressable header', async () => {
    await render();
    const drawer = action('角田浜。地図の情報を開く');

    async function drag(distance: number) {
      await act(() => {
        for (const [type, clientY] of [
          ['mousedown', 110],
          ['mousemove', 110 + distance / 2],
          ['mousemove', 110 + distance],
          ['mouseup', 110 + distance],
        ] as const) {
          drawer.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              buttons: type === 'mouseup' ? 0 : 1,
              clientX: 90,
              clientY,
            }),
          );
        }
      });
    }

    await drag(-60);
    expect(drawer.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('スポットの情報');
    await drag(60);
    expect(drawer.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('スポットの情報');
  });

  it('requests location only from the recenter control and lets the rider stop it', async () => {
    await render();
    expect(requestLocation).not.toHaveBeenCalled();
    await act(() => action('地図を現在地に合わせる').click());
    expect(requestLocation).toHaveBeenCalledOnce();
    expect(state.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ centerRequest: 1, currentLocation: null }),
    );

    const coordinates = { latitude: 37.7, longitude: 138.9 };
    state.loc.mockReturnValue({
      status: 'active',
      coordinates,
      requestLocation,
      stopLocation,
    });
    await render();
    expect(state.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({
        centerRequest: 1,
        currentLocation: coordinates,
      }),
    );
    await act(() => action('地図を現在地に合わせる').click());
    expect(requestLocation).toHaveBeenCalledOnce();
    expect(state.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({
        centerRequest: 2,
        currentLocation: coordinates,
      }),
    );
    await act(() => action('現在地をオフにする').click());
    expect(stopLocation).toHaveBeenCalledOnce();
  });
});
