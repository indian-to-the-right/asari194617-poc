import type { Spot } from '@/api';

export type SpotCursor = { before_created_at: string; before_id: number };

export function nextSpotCursor(
  page: Pick<Spot, 'id' | 'created_at'>[],
  limit: number,
): SpotCursor | null {
  const last = page.at(-1);
  // Keep the original timestamp. Converting through Date loses microseconds.
  return last && page.length === limit
    ? { before_created_at: last.created_at, before_id: last.id }
    : null;
}
