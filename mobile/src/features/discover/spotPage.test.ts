import { describe, expect, it } from 'vitest';

import { nextSpotCursor } from './spotPage';

describe('nextSpotCursor', () => {
  it.each([16, 20])(
    'preserves the boundary after 10,000 results at page size %i',
    (limit) => {
      const created_at = '2026-01-01T00:00:00.123456Z';
      const spots = Array.from({ length: 10021 }, (_, index) => ({
        id: 10021 - index,
        created_at,
      }));
      for (let start = 0; start < spots.length; start += limit) {
        const page = spots.slice(start, start + limit);
        expect(nextSpotCursor(page, limit)).toEqual(
          start + limit <= spots.length
            ? {
                before_id: 10022 - start - limit,
                before_created_at: created_at,
              }
            : null,
        );
      }
      expect(nextSpotCursor([], limit)).toBeNull();
    },
  );
});
