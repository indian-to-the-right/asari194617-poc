import {
  useRef,
  type KeyboardEvent,
  type TouchEvent,
  type WheelEvent,
} from 'react';
import {
  Platform,
  RefreshControl,
  type ScrollViewProps,
  type ViewStyle,
} from 'react-native';

import { useTheme } from './useTheme';

const threshold = 56;
const wheelPause = 180;
const webScrollStyle = { overscrollBehaviorY: 'contain' } as ViewStyle;
const refreshActions = [{ name: 'refresh', label: '更新する' }];

type ScrollRefreshProps = Pick<
  ScrollViewProps,
  | 'accessibilityActions'
  | 'alwaysBounceVertical'
  | 'aria-busy'
  | 'onAccessibilityAction'
  | 'onKeyDown'
  | 'onTouchCancelCapture'
  | 'onTouchEndCapture'
  | 'onTouchStartCapture'
  | 'refreshControl'
  | 'style'
  | 'tabIndex'
> & { onWheel?: (event: WheelEvent<HTMLElement>) => void };

export function refreshInstruction() {
  return Platform.OS === 'web'
    ? '画面の上端で上にスクロールすると更新できます。'
    : '画面の上端から引き下げると更新できます。';
}

export function useScrollRefresh(
  onRefresh?: () => void,
  refreshing = false,
): ScrollRefreshProps {
  const { colors } = useTheme();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const wheel = useRef({ distance: 0, at: -Infinity });
  if (!onRefresh) return {};

  function refresh() {
    if (!refreshing) onRefresh?.();
  }

  if (Platform.OS !== 'web') {
    return {
      accessibilityActions: refreshActions,
      alwaysBounceVertical: true,
      onAccessibilityAction: ({ nativeEvent }) => {
        if (nativeEvent.actionName === 'refresh') refresh();
      },
      refreshControl: (
        <RefreshControl
          colors={[colors.primary]}
          onRefresh={refresh}
          refreshing={refreshing}
          tintColor={colors.primary}
        />
      ),
    };
  }

  return {
    'aria-busy': refreshing,
    style: webScrollStyle,
    tabIndex: 0,
    onKeyDown: (nativeEvent) => {
      const event = nativeEvent as unknown as KeyboardEvent<HTMLElement>;
      if (
        event.key === 'ArrowUp' &&
        !event.repeat &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.target === event.currentTarget &&
        event.currentTarget.scrollTop <= 1
      ) {
        event.preventDefault();
        refresh();
      }
    },
    onTouchStartCapture: (nativeEvent) => {
      const event = nativeEvent as unknown as TouchEvent<HTMLElement>;
      const touch = event.touches[0];
      touchStart.current =
        event.touches.length === 1 &&
        touch &&
        event.currentTarget.scrollTop <= 1
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    },
    onTouchCancelCapture: () => {
      touchStart.current = null;
    },
    onTouchEndCapture: (nativeEvent) => {
      const event = nativeEvent as unknown as TouchEvent<HTMLElement>;
      const start = touchStart.current;
      touchStart.current = null;
      const touch = event.changedTouches[0];
      if (!start || !touch || event.currentTarget.scrollTop > 1) return;
      const distance = touch.clientY - start.y;
      if (
        distance >= threshold &&
        distance > Math.abs(touch.clientX - start.x)
      ) {
        refresh();
      }
    },
    onWheel: (event) => {
      const { currentTarget, timeStamp, deltaY, deltaX, deltaMode } = event;
      if (
        currentTarget.scrollTop > 1 ||
        deltaY >= 0 ||
        Math.abs(deltaX) >= Math.abs(deltaY) ||
        event.ctrlKey
      ) {
        wheel.current.distance = 0;
        return;
      }
      const previous =
        timeStamp - wheel.current.at <= wheelPause ? wheel.current.distance : 0;
      const scale =
        deltaMode === 0 ? 1 : deltaMode === 1 ? 16 : currentTarget.clientHeight;
      const distance = previous - deltaY * scale;
      wheel.current = { distance, at: timeStamp };
      if (previous < threshold && distance >= threshold) refresh();
    },
  };
}
