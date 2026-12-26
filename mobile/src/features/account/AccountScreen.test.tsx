// @vitest-environment jsdom
import React, { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountScreen } from './AccountScreen';

const useSession = vi.hoisted(() => vi.fn());
const replayInterfaceGuide = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('expo-glass-effect', () => ({
  GlassView: () => null,
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('lucide-react-native', () => {
  const icon = () => null;
  return {
    ChevronDown: icon,
    ChevronRight: icon,
    ChevronUp: icon,
    CircleHelp: icon,
    KeyRound: icon,
    LogOut: icon,
    Route: icon,
    ShieldCheck: icon,
    Trash2: icon,
    UserRound: icon,
  };
});
vi.mock('../../session', () => ({ useSession }));
vi.mock('../feed/DraftProvider', () => ({
  useDraftRecovery: () => ({ signingIn: false }),
}));
vi.mock('../onboarding', () => ({ replayInterfaceGuide }));
vi.mock('./DraftLoginLink', () => ({ DraftLoginLink: () => null }));
vi.mock('./PasskeySettings', () => ({
  PasskeySettings: () => 'パスキーを管理する',
}));

describe('account management', () => {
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
    const element = container.querySelector<HTMLElement>(
      `[aria-label^="${label}"]`,
    );
    if (!element) throw new Error(`Action missing: ${label}`);
    return element;
  }

  it('shows the routes shortcut and discloses security controls only when opened', async () => {
    const onOpenRoutes = vi.fn();
    useSession.mockReturnValue({
      status: 'ready',
      user: {
        id: 1,
        username: 'rider',
        display_name: 'Rider',
        has_email: true,
      },
      token: 'test-token',
      logout: { status: 'unconfirmed' },
    });
    await act(() => root.render(<AccountScreen onOpenRoutes={onOpenRoutes} />));

    const security = action('ログインとセキュリティ');
    expect(security.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).toContain('Rider');
    expect(container.textContent).not.toContain('アカウントを削除する');
    expect(container.textContent).not.toContain('パスキーを管理する');
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    await act(() => action('保存したルート').click());
    expect(onOpenRoutes).toHaveBeenCalledOnce();

    await act(() => security.click());
    expect(security.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('パスキーを管理する');
    const deleteAccount = action('アカウントを削除する');
    const panel = document.getElementById(
      security.getAttribute('aria-controls') ?? '',
    );
    expect(panel).toBe(security.nextElementSibling);
    expect(panel?.contains(deleteAccount)).toBe(true);
    expect(container.textContent).not.toContain('他のセッションを終了する');
    expect(deleteAccount.closest('[aria-hidden="true"]')).toBeNull();
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);

    await act(() => security.click());
    expect(security.getAttribute('aria-expanded')).toBe('false');
    expect(deleteAccount.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('lets a signed-out rider replay the guide from My Page', async () => {
    useSession.mockReturnValue({ status: 'ready', user: null });
    await act(() => root.render(<AccountScreen onOpenRoutes={() => {}} />));
    await act(() => action('使い方を見る').click());
    expect(replayInterfaceGuide).toHaveBeenCalledOnce();
  });

  it('retries a session restore through the scroll surface', async () => {
    const pending = Promise.withResolvers<void>();
    const retry = vi.fn(() => pending.promise);
    useSession.mockReturnValue({
      status: 'ready',
      user: null,
      restoreError: '通信できませんでした。',
      retry,
    });
    await act(() => root.render(<AccountScreen />));

    expect(container.textContent).toContain(
      '上にスクロールすると更新できます。',
    );
    expect(container.textContent).not.toContain('再試行する');
    const scroller = container.querySelector(
      '[aria-busy="false"][tabindex="0"]',
    );
    if (!scroller) throw new Error('Refreshable scroll view missing');
    const gesture = () =>
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true });
    await act(() => scroller.dispatchEvent(gesture()));
    expect(scroller.getAttribute('aria-busy')).toBe('true');
    await act(() => scroller.dispatchEvent(gesture()));
    expect(retry).toHaveBeenCalledOnce();
    await act(() => pending.resolve());
    expect(scroller.getAttribute('aria-busy')).toBe('false');
  });

  it('keeps a pending email association when the panel is closed and reopened', async () => {
    const pending = Promise.withResolvers<void>();
    const requestEmailLink = vi.fn(() => pending.promise);
    useSession.mockReturnValue({
      status: 'ready',
      user: {
        id: 2,
        username: 'legacy',
        display_name: 'Rider',
        has_email: false,
      },
      token: 'test-token',
      requestEmailLink,
    });
    await act(() => root.render(<AccountScreen />));
    const security = action('ログインとセキュリティ');
    expect(security.textContent).toContain('メールアドレスを登録してください');
    expect(container.querySelector('input')).toBeNull();

    await act(() => security.click());
    const field = container.querySelector('input');
    if (!field) throw new Error('Email field missing');
    const { set } = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!;
    await act(() => {
      set!.call(field, 'rider@example.com');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => action('メールでリンクを送る').click());
    expect(requestEmailLink).toHaveBeenCalledExactlyOnceWith(
      'rider@example.com',
    );

    await act(() => security.click());
    expect(field.closest('[aria-hidden="true"]')).not.toBeNull();
    await act(() => pending.resolve());
    await act(() => security.click());
    expect(container.textContent).toContain(
      '届いたメールのリンクを開いてください。',
    );
    expect(action('リンクを送り直す')).toBeDefined();
    expect(requestEmailLink).toHaveBeenCalledOnce();
  });
});
