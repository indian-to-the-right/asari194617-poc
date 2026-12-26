import {
  createContext,
  useCallback,
  useContext,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { GuideTarget } from './guideModel';

export type GuideAnchorView = ComponentRef<typeof View>;

export type GuideAnchors = {
  set: (target: GuideTarget, view: GuideAnchorView | null) => void;
  layoutChanged: (target: GuideTarget) => void;
};

export const GuideAnchorsContext = createContext<GuideAnchors | null>(null);

export function GuideAnchor({
  target,
  style,
  children,
}: {
  target: GuideTarget;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const anchors = useContext(GuideAnchorsContext);
  const attach = useCallback(
    (view: GuideAnchorView | null) => anchors?.set(target, view),
    [anchors, target],
  );

  return (
    <View
      ref={attach}
      collapsable={false}
      style={style}
      onLayout={() => anchors?.layoutChanged(target)}
    >
      {children}
    </View>
  );
}
