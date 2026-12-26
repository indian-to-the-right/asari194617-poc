import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  LocateFixed,
  Maximize2,
  Minimize2,
} from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useRiderLocation } from '@/features/location';
import {
  Button,
  GlassSurface,
  IconButton,
  ThemedText,
  useScrollRefresh,
  useTheme,
} from '@/ui';

import { canCenterMapOnLocation, MapPreview } from './MapPreview';
import type { MapPreviewProps } from './types';

type WorkspaceProps = Omit<
  MapPreviewProps,
  'currentLocation' | 'centerRequest' | 'mapPadding'
> & {
  drawerTitle: string;
  drawerSummary?: string;
  children: ReactNode;
  onBack?: () => void;
  onExpand?: (selectedSpotId?: number) => void;
  initiallyFullScreen?: boolean;
  onRefresh: () => void;
  refreshing: boolean;
};

function createDrawerDrag(setExpanded: (expanded: boolean) => void) {
  let distanceAtCapture = 0;
  return PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => {
      const vertical = Math.abs(dy);
      if (vertical <= 16 || vertical <= Math.abs(dx)) return false;
      distanceAtCapture = dy;
      return true;
    },
    onPanResponderRelease: (_, { dy }) => {
      // PanResponder resets displacement when it takes over an existing press.
      const distance = distanceAtCapture + dy;
      if (Math.abs(distance) > 16) setExpanded(distance < 0);
    },
  });
}

export function MapWorkspace({
  drawerTitle,
  drawerSummary,
  children,
  onBack,
  onExpand,
  initiallyFullScreen = false,
  onRefresh,
  refreshing,
  ...map
}: WorkspaceProps) {
  const { colors, radius, spacing } = useTheme();
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { status, coordinates, requestLocation, stopLocation } =
    useRiderLocation();
  const [fullScreen, setFullScreen] = useState(initiallyFullScreen);
  const [expanded, setExpanded] = useState(false);
  const [drawerFocused, setDrawerFocused] = useState(false);
  const [drawerHeight, setDrawerHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [centerRequest, setCenterRequest] = useState(0);
  const [showLocationStatus, setShowLocationStatus] = useState(false);
  const scrollRefresh = useScrollRefresh(onRefresh, refreshing);
  const locationSupported = canCenterMapOnLocation();
  const locationRunning = status === 'requesting' || status === 'active';
  const bottomControls = bottom + (fullScreen ? 0 : drawerHeight) + spacing.md;
  const topOverlay = (onBack ? top : 0) + spacing.md;
  const sidePadding = (onBack ? Math.max(left, right) : 0) + spacing.md;
  const mapPadding = {
    top: topOverlay + (onBack || locationRunning ? 46 : 0),
    bottom: bottomControls,
    left: sidePadding,
    right: sidePadding,
  };
  const drawerDrag = useMemo(() => createDrawerDrag(setExpanded), []);

  function centerOnLocation() {
    setCenterRequest((previous) => previous + 1);
    setShowLocationStatus(true);
    if (!coordinates && status !== 'requesting') void requestLocation();
  }

  function toggleFullScreen() {
    if (onExpand && !fullScreen) {
      onExpand(map.selectedSpot?.id);
    } else {
      setFullScreen(!fullScreen);
    }
  }

  const locationNotice =
    showLocationStatus && !coordinates
      ? {
          idle: undefined,
          active: undefined,
          requesting: '現在地を確認しています。',
          denied:
            '現在地を表示するには、端末の設定で位置情報を許可してください。',
          unavailable: '現在地を取得できませんでした。',
        }[status]
      : undefined;
  const DrawerIcon = expanded ? ChevronDown : ChevronUp;
  const FullScreenIcon = fullScreen ? Minimize2 : Maximize2;

  return (
    <View
      style={[styles.workspace, { backgroundColor: colors.surfaceSubtle }]}
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
    >
      <MapPreview
        {...map}
        currentLocation={coordinates}
        centerRequest={centerRequest}
        mapPadding={mapPadding}
        onSelect={(id) => {
          map.onSelect(id);
          if (!fullScreen) setExpanded(true);
        }}
      />
      {onBack ? (
        <GlassSurface
          interactive
          style={[styles.overlay, { top: topOverlay, left: sidePadding }]}
        >
          <IconButton
            label="戻る"
            variant="plain"
            icon={<ArrowLeft color={colors.text} size={21} />}
            onPress={onBack}
          />
        </GlassSurface>
      ) : null}
      {locationSupported && locationRunning ? (
        <View style={[styles.overlay, { top: topOverlay, right: sidePadding }]}>
          <Button
            label="現在地をオフにする"
            variant="secondary"
            onPress={() => {
              setShowLocationStatus(false);
              stopLocation();
            }}
          />
        </View>
      ) : null}
      <View
        style={[
          styles.overlay,
          { right: sidePadding, bottom: bottomControls, gap: spacing.sm },
        ]}
      >
        {locationNotice ? (
          <GlassSurface
            style={[styles.locationNotice, { padding: spacing.md }]}
          >
            <ThemedText accessibilityLiveRegion="polite" variant="small">
              {locationNotice}
            </ThemedText>
          </GlassSurface>
        ) : null}
        <GlassSurface interactive style={styles.control}>
          <IconButton
            label={
              fullScreen ? '地図の全画面表示を閉じる' : '地図を全画面にする'
            }
            variant="plain"
            icon={<FullScreenIcon color={colors.text} size={21} />}
            onPress={toggleFullScreen}
            testID="map-fullscreen"
          />
        </GlassSurface>
        {locationSupported ? (
          <GlassSurface interactive style={styles.control}>
            <IconButton
              label="地図を現在地に合わせる"
              variant="plain"
              icon={<LocateFixed color={colors.primary} size={21} />}
              onPress={centerOnLocation}
              testID="map-current-location"
            />
          </GlassSurface>
        ) : null}
      </View>
      {!fullScreen ? (
        <View
          onLayout={(event) => setDrawerHeight(event.nativeEvent.layout.height)}
          style={[
            styles.sheet,
            {
              bottom,
              maxHeight: viewportHeight
                ? Math.max(120, viewportHeight * 0.56 - bottom)
                : undefined,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
            },
          ]}
        >
          <View {...drawerDrag.panHandlers}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              aria-expanded={expanded}
              accessibilityLabel={`${drawerTitle}。${drawerSummary ? `${drawerSummary}。` : ''}${expanded ? '地図の情報を閉じる' : '地図の情報を開く'}`}
              testID="map-drawer-toggle"
              onFocus={() => setDrawerFocused(true)}
              onBlur={() => setDrawerFocused(false)}
              onPress={() => setExpanded(!expanded)}
              style={({ pressed }) => [
                styles.sheetHeader,
                {
                  backgroundColor:
                    pressed || drawerFocused
                      ? colors.surfaceSubtle
                      : colors.surface,
                  paddingHorizontal: spacing.lg,
                  paddingTop: spacing.sm,
                  paddingBottom: spacing.md,
                  gap: spacing.xs,
                },
              ]}
            >
              <View
                style={[styles.handle, { backgroundColor: colors.mutedText }]}
              />
              <View style={[styles.summaryRow, { gap: spacing.md }]}>
                <View style={styles.summaryText}>
                  <ThemedText variant="subheading">{drawerTitle}</ThemedText>
                  {drawerSummary ? (
                    <ThemedText tone="muted" variant="small">
                      {drawerSummary}
                    </ThemedText>
                  ) : null}
                </View>
                <DrawerIcon color={colors.mutedText} size={21} />
              </View>
            </Pressable>
          </View>
          {expanded ? (
            <ScrollView
              {...scrollRefresh}
              contentInsetAdjustmentBehavior="never"
              style={[styles.drawerScroll, scrollRefresh.style]}
              contentContainerStyle={{
                gap: spacing.md,
                paddingHorizontal: spacing.lg,
                paddingBottom: spacing.lg,
              }}
            >
              {children}
            </ScrollView>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  workspace: { flex: 1 },
  overlay: { position: 'absolute' },
  control: { alignSelf: 'flex-end' },
  locationNotice: { maxWidth: 240, alignSelf: 'flex-end' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignSelf: 'center',
    maxWidth: 720,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  sheetHeader: { minHeight: 48, justifyContent: 'center' },
  handle: {
    width: 34,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    opacity: 0.5,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  summaryText: { flex: 1 },
  drawerScroll: { flexGrow: 0, flexShrink: 1 },
});
