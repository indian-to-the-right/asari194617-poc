// @vitest-environment jsdom
import React, { act, type PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { ScrollView } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useScrollRefresh } from './refresh';

vi.mock('react-native', () => vi.importActual('react-native-web'));

function List({
  onRefresh,
  refreshing,
  children,
}: PropsWithChildren<{
  onRefresh: () => void;
  refreshing?: boolean;
}>) {
  return (
    <ScrollView {...useScrollRefresh(onRefresh, refreshing)} testID="list">
      {children}
    </ScrollView>
  );
}

describe('pull to refresh on the web', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const refresh = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    refresh.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(refreshing = false) {
    await act(() =>
      root.render(
        <List onRefresh={refresh} refreshing={refreshing}>
          <input aria-label="Search" />
        </List>,
      ),
    );
    return container.querySelector<HTMLElement>('[data-testid="list"]')!;
  }

  function wheel(element: HTMLElement, deltaY: number, time: number) {
    const event = new WheelEvent('wheel', { bubbles: true, deltaY });
    Object.defineProperty(event, 'timeStamp', { value: time });
    element.dispatchEvent(event);
  }

  it('refreshes once per upward scroll at the top', async () => {
    const list = await render();
    list.scrollTop = 10;
    wheel(list, -80, 1);
    expect(refresh).not.toHaveBeenCalled();

    list.scrollTop = 0;
    wheel(list, -25, 15);
    wheel(list, -40, 30);
    wheel(list, -50, 45);
    expect(refresh).toHaveBeenCalledOnce();

    wheel(list, -80, 500);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('limits ArrowUp to the focused list and ignores it during a read', async () => {
    const list = await render(true);
    const pressUp = (element: HTMLElement) =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }),
      );
    pressUp(list);
    expect(refresh).not.toHaveBeenCalled();

    await render();
    pressUp(container.querySelector('input')!);
    expect(refresh).not.toHaveBeenCalled();

    pressUp(list);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('refreshes for a vertical pull from the top on touch devices', async () => {
    const list = await render();
    function touch(type: 'touchstart' | 'touchend', x: number, y: number) {
      const position = { clientX: x, clientY: y } as Touch;
      list.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          touches: type === 'touchstart' ? [position] : [],
          changedTouches: [position],
        }),
      );
    }

    touch('touchstart', 30, 50);
    touch('touchend', 150, 120);
    expect(refresh).not.toHaveBeenCalled();

    touch('touchstart', 30, 50);
    touch('touchend', 35, 120);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
