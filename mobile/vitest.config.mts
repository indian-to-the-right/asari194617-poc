import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      include: [
        'src/api/**/*.ts',
        'src/ui/theme.ts',
        'src/features/detail/directions.ts',
        'src/features/feed/postPage.ts',
        'src/session/model.ts',
        'src/features/discover/searchHistory.ts',
        'src/features/home/emailToken.ts',
        'src/features/map/postGroups.ts',
        'src/features/onboarding/model.ts',
        'src/features/routes/model.ts',
        'src/features/routes/repository.ts',
      ],
      exclude: ['src/**/*.test.ts', 'src/api/index.ts'],
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
