import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      include: [
        'src/api/**/*.ts',
        'src/ui/theme.ts',
        'src/features/detail/directions.ts',
        'src/features/feed/postPage.ts',
        'src/features/favorites/model.ts',
        'src/session/model.ts',
        'src/features/discover/searchHistory.ts',
        'src/features/discover/spotPage.ts',
        'src/features/discover/useSpotSearch.ts',
        'src/features/home/emailToken.ts',
        'src/features/location/model.ts',
        'src/features/location/nearby.ts',
        'src/features/map/postGroups.ts',
        'src/features/onboarding/model.ts',
        'src/features/routes/model.ts',
        'src/features/routes/repository.ts',
      ],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/api/index.ts'],
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
