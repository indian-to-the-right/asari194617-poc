import { ApiError, type api, type Spot } from '../../api';

// Only a link without a target may default to the first spot.
export function parseMapSpotId(
  value?: string | string[],
): number | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return id > 0 && id <= 2_147_483_647 ? id : null;
}

export async function loadMapSpots(
  client: Pick<typeof api, 'listSpots' | 'getSpot'>,
  spotId: number | null | undefined,
  signal: AbortSignal,
) {
  const spots = await client.listSpots({ limit: 100 }, undefined, signal);
  if (spotId == null || spots.some((spot) => spot.id === spotId)) return spots;
  try {
    const requested = await client.getSpot(spotId, undefined, signal);
    return [requested, ...spots];
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return spots;
    throw error;
  }
}

export function selectMapSpot(
  spots: Spot[],
  selectedId: number | null | undefined,
) {
  const focusedSpot = spots.find((spot) => spot.id === selectedId);
  return {
    focusedSpot,
    selectedSpot: selectedId === undefined ? spots[0] : focusedSpot,
  };
}
