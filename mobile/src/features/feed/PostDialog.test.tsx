// @vitest-environment jsdom
import React, { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PostDialog } from './PostDialog';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('react-native-web')),
  Modal: ({
    children,
    presentationStyle,
    transparent,
  }: PropsWithChildren<{
    presentationStyle?: string;
    transparent?: boolean;
  }>) => (
    <div
      data-presentation={presentationStyle ?? 'default'}
      data-transparent={transparent ?? false}
    >
      {children}
    </div>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: PropsWithChildren) => children,
  SafeAreaView: ({ children }: PropsWithChildren) => children,
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'post-idempotency-key' }));
vi.mock('expo-glass-effect', () => ({
  GlassView: () => null,
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('lucide-react-native', () => ({
  X: () => null,
  Flag: () => null,
  MapPin: () => null,
}));

describe('post and report editor', () => {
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
    vi.unstubAllGlobals();
  });

  function action(label: string) {
    const button = container.querySelector<HTMLElement>(
      `[role="button"][aria-label="${label}"]`,
    );
    if (!button) throw new Error(`Action missing: ${label}`);
    return button;
  }

  async function write(text: string) {
    const field = container.querySelector('textarea');
    if (!field) throw new Error('Editor missing');
    await act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )?.set?.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('presents the spot composer full-screen and keeps the draft key on failure', async () => {
    const submission = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(undefined);
    const close = vi.fn();
    const target = {
      kind: 'compose',
      spotId: 12,
      spotName: '角田浜',
    } as const;
    await act(() =>
      root.render(
        <PostDialog
          action={target}
          draft={{
            action: target,
            body: '夕方に立ち寄りました。',
            idempotencyKey: 'existing-key',
          }}
          onClose={close}
          onSubmit={submission}
        />,
      ),
    );
    expect(
      container
        .querySelector('[data-presentation="fullScreen"]')
        ?.getAttribute('data-transparent'),
    ).toBe('false');
    expect(container.textContent).toContain('角田浜に関連付けて投稿します。');
    expect(container.querySelector('textarea')?.value).toBe(
      '夕方に立ち寄りました。',
    );
    expect(action('下書きを破棄する')).toBeDefined();

    await act(() => action('投稿する').click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '投稿できませんでした。',
    );
    expect(close).not.toHaveBeenCalled();
    await act(() => action('投稿する').click());
    expect(submission.mock.calls).toEqual([
      ['夕方に立ち寄りました。', 'existing-key'],
      ['夕方に立ち寄りました。', 'existing-key'],
    ]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('requires a reason in the full-screen report editor and prevents exit during send', async () => {
    const pending = Promise.withResolvers<void>();
    const submission = vi.fn(() => pending.promise);
    const close = vi.fn();
    await act(() =>
      root.render(
        <PostDialog
          action={{ kind: 'report', id: 9, author: 'ナオ' }}
          onClose={close}
          onSubmit={submission}
        />,
      ),
    );
    expect(
      container.querySelector('[data-presentation="fullScreen"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('ナオさんの投稿を報告します。');
    expect(container.querySelector('textarea')?.maxLength).toBe(300);
    expect(action('報告を送る').getAttribute('aria-disabled')).toBe('true');
    await write('  内容の確認をお願いします。  ');
    await act(() => action('報告を送る').click());
    expect(submission).toHaveBeenCalledExactlyOnceWith(
      '内容の確認をお願いします。',
      undefined,
    );
    await act(() => action('キャンセルする').click());
    expect(close).not.toHaveBeenCalled();
    await act(() => pending.resolve());
    expect(close).toHaveBeenCalledOnce();
  });
});
