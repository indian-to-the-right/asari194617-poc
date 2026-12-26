import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../api';
import { createSessionModel } from '../../session/model';
import { FavoriteProvider } from '../favorites';
import { DiscoverScreen } from './DiscoverScreen';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

let session: ReturnType<typeof createSessionModel>;
const useFocusEffect = vi.hoisted(() => vi.fn<(effect: () => void) => void>());
vi.mock('@/session', () => ({ useSession: () => session.getSnapshot() }));
vi.mock('@/api', () => vi.importActual('../../api'));
vi.mock('@/features/onboarding', () => ({
  GuideAnchor: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('expo-router', () => ({ useFocusEffect }));
vi.mock('react-native', () => ({
  RefreshControl: () => null,
  ScrollView: () => null,
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('lucide-react-native', () => ({ Map: () => null }));
vi.mock('@/ui', () => ({
  Screen: ({ children }: { children: ReactNode }) => children,
  State: ({ title }: { title: string }) => title,
  ScreenHeader: ({ title }: { title: string }) => title,
  Button: () => null,
  Chip: () => null,
  useTheme: () => ({ colors: {}, spacing: {} }),
}));
vi.mock('./SpotSearch', () => ({ SpotSearch: () => null }));
vi.mock('./SpotCard', () => ({ SpotCard: () => 'saved control' }));

function renderFocused() {
  useFocusEffect.mockClear();
  const output = renderToStaticMarkup(
    createElement(
      FavoriteProvider,
      null,
      createElement(DiscoverScreen, {
        onOpenMap: vi.fn(),
        onOpenSpot: vi.fn(),
        onRequireAccount: vi.fn(),
      }),
    ),
  );
  for (const [effect] of useFocusEffect.mock.calls) effect();
  return output;
}

describe('discover startup', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['signed in', 'valid-token', 'valid-token'],
    ['guest', null, null],
    ['restore failed', 'offline-token', null],
  ])(
    'waits for the session before requesting spots for %s',
    async (_, token, expected) => {
      const spots = vi.spyOn(api, 'listSpots').mockResolvedValue([]);
      const identity = vi.spyOn(api, 'getMe');
      const pending =
        Promise.withResolvers<Awaited<ReturnType<typeof api.getMe>>>();
      identity.mockReturnValue(pending.promise);
      session = createSessionModel(api, {
        readToken: async () => token,
        writeToken: vi.fn(),
        removeToken: vi.fn(),
      });
      const restoring = session.retry();
      if (token)
        await vi.waitFor(() => expect(identity).toHaveBeenCalledOnce());
      expect(renderFocused()).toBe('寄り道先を読み込んでいます');
      expect(spots).not.toHaveBeenCalled();

      if (token && !expected) pending.reject(new ApiError('network'));
      else
        pending.resolve({
          id: 1,
          username: 'rider',
          display_name: 'Rider',
          has_email: true,
        });
      await restoring;
      expect(renderFocused()).toContain('寄り道を探す');
      expect(spots).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ limit: 16 }),
        expected,
        expect.any(AbortSignal),
      );
    },
  );
});
