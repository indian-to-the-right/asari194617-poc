import type { ColorSchemeName } from 'react-native';

const lightColors = {
  background: '#F3F6FA',
  surface: '#FFFFFF',
  surfaceSubtle: '#EAF0F7',
  text: '#142B44',
  mutedText: '#53657A',
  border: '#CBD7E5',
  inputBorder: '#72849B',
  primary: '#2158A6',
  onPrimary: '#FFFFFF',
  primarySubtle: '#E0EDFD',
  danger: '#A32936',
  onDanger: '#FFFFFF',
  dangerSubtle: '#FBE9EA',
  success: '#17623B',
  successSubtle: '#E0F3E9',
  disabled: '#E2EAF3',
  overlay: '#0B172766',
};

const darkColors: typeof lightColors = {
  background: '#0B1727',
  surface: '#132339',
  surfaceSubtle: '#1C314A',
  text: '#EDF4FC',
  mutedText: '#AABBD0',
  border: '#39506C',
  inputBorder: '#6B7E96',
  primary: '#9BC7FF',
  onPrimary: '#102946',
  primarySubtle: '#233E5E',
  danger: '#FFAFB5',
  onDanger: '#451218',
  dangerSubtle: '#48252D',
  success: '#90DBB2',
  successSubtle: '#173C32',
  disabled: '#273D57',
  overlay: '#020810AA',
};

const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
const radius = { sm: 8, md: 12, lg: 18, xl: 24, pill: 999 } as const;

const lightTheme = { colors: lightColors, isDark: false, spacing, radius };
const darkTheme = { colors: darkColors, isDark: true, spacing, radius };

export function themeForColorScheme(scheme: ColorSchemeName | null) {
  return scheme === 'dark' ? darkTheme : lightTheme;
}
