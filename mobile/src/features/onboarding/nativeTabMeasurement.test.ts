import { beforeEach, expect, it, vi } from 'vitest';

import type { GuideAnchorView } from './GuideAnchor';
import { measureNativeTab } from './nativeTabMeasurement';

const hooks = vi.hoisted(() => ({
  findNodeHandle: vi.fn(),
  requireOptionalNativeModule: vi.fn(),
}));

vi.mock('expo', () => ({
  requireOptionalNativeModule: hooks.requireOptionalNativeModule,
}));
vi.mock('react-native', () => ({ findNodeHandle: hooks.findNodeHandle }));

const overlay = {} as GuideAnchorView;
const tab = { target: 'tab-saved', label: '保存済み' };

beforeEach(() => {
  vi.resetAllMocks();
  hooks.findNodeHandle.mockReturnValue(42);
});

it('uses the modal native view and preserves the measured tab frame', async () => {
  const frame = { x: 207, y: 761, width: 87, height: 52 };
  const measure = vi.fn().mockResolvedValue(frame);
  hooks.requireOptionalNativeModule.mockReturnValue({ measure });

  await expect(measureNativeTab(overlay, tab)).resolves.toEqual(frame);
  expect(hooks.findNodeHandle).toHaveBeenCalledWith(overlay);
  expect(measure).toHaveBeenCalledWith(42, 'tab-saved', '保存済み');
});

it('returns no frame while a supported native window is unavailable', async () => {
  hooks.requireOptionalNativeModule.mockReturnValue(null);
  await expect(measureNativeTab(overlay, tab)).resolves.toBeNull();

  hooks.requireOptionalNativeModule.mockReturnValue({
    measure: vi.fn().mockRejectedValue(new Error('The modal has closed.')),
  });
  await expect(measureNativeTab(overlay, tab)).resolves.toBeNull();
});
