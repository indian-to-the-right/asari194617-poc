import { router, usePathname } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, ThemedText, useTheme } from '@/ui';

import { GuideAnchorsContext, type GuideAnchorView } from './GuideAnchor';
import { guideTabs, interfaceGuideSteps, type GuideTarget } from './guideModel';
import {
  finishInterfaceGuide,
  useInterfaceGuideState,
} from './interfaceGuideState';
import { useOnboarding } from './useOnboarding';

type Frame = { x: number; y: number; width: number; height: number };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { position: 'absolute', backgroundColor: '#07131DD1' },
  highlight: { position: 'absolute', borderRadius: 14, borderWidth: 2 },
  card: { alignSelf: 'center', width: '100%', maxWidth: 420 },
  placement: { position: 'absolute', left: 0, right: 0 },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
});

function nativeTabFrame(
  target: GuideTarget,
  width: number,
  height: number,
  bottom: number,
) {
  if (Platform.OS === 'web' || width > 600 || width > height) return null;
  const tab = Object.values(guideTabs).find((item) => item.target === target);
  if (!tab) return null;

  // The native tab bar belongs to the OS and exposes no individual JS layout refs.
  const floating =
    Platform.OS === 'ios' &&
    Number.parseInt(String(Platform.Version), 10) >= 26;
  const margin = floating ? 16 : 0;
  const itemWidth = (width - 2 * margin) / Object.keys(guideTabs).length;
  const itemHeight = floating ? 55 : Platform.OS === 'android' ? 64 : 49;
  return {
    x: margin + tab.index * itemWidth,
    y: height - bottom - itemHeight - (floating ? 6 : 0),
    width: itemWidth,
    height: itemHeight,
  };
}

function clampFrame(frame: Frame | null, width: number, height: number) {
  if (!frame) return null;
  const margin = 4;
  const x = Math.max(0, frame.x - margin);
  const y = Math.max(0, frame.y - margin);
  const right = Math.min(width, frame.x + frame.width + margin);
  const bottom = Math.min(height, frame.y + frame.height + margin);
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
}

function Spotlight({ frame, color }: { frame: Frame | null; color: string }) {
  if (!frame) return <View style={[styles.scrim, StyleSheet.absoluteFill]} />;
  const { x, y, width, height } = frame;
  const scrims: ViewStyle[] = [
    { top: 0, left: 0, right: 0, height: y },
    { top: y, left: 0, width: x, height },
    { top: y, left: x + width, right: 0, height },
    { top: y + height, left: 0, right: 0, bottom: 0 },
  ];
  return (
    <>
      {scrims.map((scrim, index) => (
        <View key={index} style={[styles.scrim, scrim]} />
      ))}
      <View
        style={[
          styles.highlight,
          { left: x, top: y, width, height, borderColor: color },
        ]}
      />
    </>
  );
}

export function InterfaceGuide({ children }: { children: ReactNode }) {
  const guide = useInterfaceGuideState();
  const { completed } = useOnboarding();
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const pathname = usePathname();
  const [index, setIndex] = useState(0);
  const [revision, setRevision] = useState(0);
  const [measured, setMeasured] = useState<{
    target: GuideTarget;
    frame: Frame;
  }>();
  const anchors = useRef(new Map<GuideTarget, GuideAnchorView>());
  const step = interfaceGuideSteps[index];
  const visible =
    completed &&
    (guide === 'pending' || guide === 'replaying') &&
    Object.hasOwn(guideTabs, pathname);
  const onTargetRoute = pathname === step.route;
  const last = index === interfaceGuideSteps.length - 1;
  const registry = useMemo(
    () => ({
      set(target: GuideTarget, view: GuideAnchorView | null) {
        if (view) anchors.current.set(target, view);
        else anchors.current.delete(target);
      },
      layoutChanged(target: GuideTarget) {
        if (visible && target === step.target)
          setRevision((value) => value + 1);
      },
    }),
    [step.target, visible],
  );

  useEffect(() => {
    if (visible && !onTargetRoute) router.navigate(step.route);
  }, [onTargetRoute, step.route, visible]);

  useEffect(() => {
    if (!visible || !onTargetRoute) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      anchors.current
        .get(step.target)
        ?.measureInWindow((x, y, anchorWidth, anchorHeight) => {
          if (!active || anchorWidth <= 0 || anchorHeight <= 0) return;
          setMeasured({
            target: step.target,
            frame: { x, y, width: anchorWidth, height: anchorHeight },
          });
        });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [height, onTargetRoute, revision, step.target, visible, width]);

  useEffect(() => {
    if (!visible || Platform.OS === 'web') return;
    const afterPresentation = setTimeout(() => {
      AccessibilityInfo.announceForAccessibility(
        `${step.title}。${step.message}`,
      );
    }, 250);
    return () => clearTimeout(afterPresentation);
  }, [step.message, step.title, visible]);

  function finish() {
    void finishInterfaceGuide();
    setIndex(0);
    setMeasured(undefined);
    if (pathname !== '/') router.navigate('/');
  }

  const frame = clampFrame(
    measured?.target === step.target
      ? measured.frame
      : nativeTabFrame(step.target, width, height, insets.bottom),
    width,
    height,
  );
  const placement =
    frame && frame.y + frame.height / 2 > height / 2
      ? { top: insets.top + spacing.lg }
      : { bottom: insets.bottom + spacing.lg };

  return (
    <GuideAnchorsContext.Provider value={registry}>
      {children}
      {visible ? (
        <Modal
          transparent
          animationType="fade"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={finish}
          onShow={Keyboard.dismiss}
        >
          <View accessibilityViewIsModal style={styles.fill}>
            <View
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              aria-hidden
            >
              <Spotlight frame={frame} color={colors.primary} />
            </View>
            <View
              style={[
                styles.placement,
                placement,
                { paddingHorizontal: spacing.lg },
              ]}
            >
              <Card style={[styles.card, { gap: spacing.md }]}>
                <ScrollView style={{ maxHeight: Math.max(100, height * 0.36) }}>
                  <ThemedText variant="caption" tone="muted">
                    {index + 1} / {interfaceGuideSteps.length}
                  </ThemedText>
                  <ThemedText
                    accessibilityRole="header"
                    variant="heading"
                    accessibilityLiveRegion="polite"
                  >
                    {step.title}
                  </ThemedText>
                  <ThemedText>{step.message}</ThemedText>
                </ScrollView>
                <View style={[styles.controls, { gap: spacing.sm }]}>
                  <Button
                    label="スキップする"
                    variant="ghost"
                    onPress={finish}
                  />
                  <Button
                    label={last ? 'はじめる' : '次へ'}
                    onPress={last ? finish : () => setIndex(index + 1)}
                  />
                </View>
              </Card>
            </View>
          </View>
        </Modal>
      ) : null}
    </GuideAnchorsContext.Provider>
  );
}
