import { useColorScheme } from 'react-native';

import { themeForColorScheme } from './theme';

export function useTheme() {
  return themeForColorScheme(useColorScheme());
}
