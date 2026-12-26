import { describe, expect, it } from 'vitest';

import { themeForColorScheme } from './theme';

function relativeLuminance(hex: string) {
  function channelLuminance(start: number) {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  }

  return (
    0.2126 * channelLuminance(1) +
    0.7152 * channelLuminance(3) +
    0.0722 * channelLuminance(5)
  );
}

function contrastRatio(foreground: string, background: string) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

const readablePairs = [
  ['text', 'background'],
  ['text', 'surface'],
  ['text', 'surfaceSubtle'],
  ['mutedText', 'background'],
  ['mutedText', 'surface'],
  ['primary', 'background'],
  ['primary', 'primarySubtle'],
  ['onPrimary', 'primary'],
  ['danger', 'dangerSubtle'],
  ['success', 'successSubtle'],
] as const;

it('uses the light palette when the system has not reported a color scheme', () => {
  expect(themeForColorScheme(null)).toEqual(themeForColorScheme('light'));
});

it('changes palette while preserving component geometry when the color scheme changes', () => {
  const light = themeForColorScheme('light');
  const dark = themeForColorScheme('dark');

  expect(light.isDark).toBe(false);
  expect(dark.isDark).toBe(true);
  expect(relativeLuminance(light.colors.background)).toBeGreaterThan(
    relativeLuminance(dark.colors.background),
  );
  expect(dark.spacing).toEqual(light.spacing);
  expect(dark.radius).toEqual(light.radius);
});

describe.each(['light', 'dark'] as const)('%s palette', (scheme) => {
  it.each(['surface', 'background', 'surfaceSubtle'] as const)(
    'keeps the input boundary visible against %s',
    (background) => {
      const { colors } = themeForColorScheme(scheme);
      for (const border of [
        colors.inputBorder,
        colors.primary,
        colors.danger,
      ]) {
        expect(
          contrastRatio(border, colors[background]),
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it.each(readablePairs)(
    '%s on %s meets normal text contrast',
    (foreground, background) => {
      const { colors } = themeForColorScheme(scheme);
      expect(
        contrastRatio(colors[foreground], colors[background]),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
});
