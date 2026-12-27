import { requireOptionalNativeModule } from 'expo';
import { findNodeHandle } from 'react-native';

import type { GuideAnchorView } from './GuideAnchor';

export type GuideFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type NativeMeasurement = {
  measure(
    overlayTag: number,
    identifier: string,
    label: string,
  ): Promise<GuideFrame | null>;
};

export async function measureNativeTab(
  overlay: GuideAnchorView,
  tab: { target: string; label: string },
) {
  const tag = findNodeHandle(overlay);
  if (typeof tag !== 'number') return null;
  try {
    const native = requireOptionalNativeModule<NativeMeasurement>(
      'YorimichiNativeTabs',
    );
    return (await native?.measure(tag, tab.target, tab.label)) ?? null;
  } catch {
    // The overlay can disappear while UIKit is resolving its tab layout.
    return null;
  }
}
