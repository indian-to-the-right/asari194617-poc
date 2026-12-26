import { describe, expect, it, vi } from 'vitest';

import { ApiError, type Spot } from '../../api';
import { loadMapSpots, parseMapSpotId, selectMapSpot } from './mapSpots';

function spot(id: number): Spot {
  return {
    id,
    name: `スポット${id}`,
    category: 'cafe',
    region: '新潟',
    description: '',
    latitude: 37,
    longitude: 139,
    parking: null,
    illustration: null,
    created_at: '2026-12-01T08:00:00Z',
    saved: false,
    post_count: 0,
  };
}

const spots = Array.from({ length: 100 }, (_, index) => spot(index + 1));
const signal = new AbortController().signal;

function client() {
  return {
    listSpots: vi.fn(async () => spots),
    getSpot: vi.fn(async (id: number) => spot(id)),
  };
}

describe('map links', () => {
  it('only defaults to the first spot when the parameter is absent', async () => {
    const api = client();
    const id = parseMapSpotId(undefined);
    const results = await loadMapSpots(api, id, signal);
    expect(selectMapSpot(results, id)).toEqual({
      selectedSpot: spots[0],
      focusedSpot: undefined,
    });
    expect(api.getSpot).not.toHaveBeenCalled();
  });

  it('does not treat malformed targets as overview links', async () => {
    const api = client();
    for (const value of ['', '0', '1.2', 'oops', '2147483648', ['1', '2']]) {
      const id = parseMapSpotId(value);
      const results = await loadMapSpots(api, id, signal);
      expect(selectMapSpot(results, id).selectedSpot).toBeUndefined();
    }
    expect(api.getSpot).not.toHaveBeenCalled();
  });

  it('focuses an existing spot without fetching it twice', async () => {
    const api = client();
    const id = parseMapSpotId('2');
    const results = await loadMapSpots(api, id, signal);
    expect(selectMapSpot(results, id)).toEqual({
      selectedSpot: spots[1],
      focusedSpot: spots[1],
    });
    expect(api.getSpot).not.toHaveBeenCalled();
  });

  it('fetches a valid spot beyond the first hundred', async () => {
    const api = client();
    const results = await loadMapSpots(api, 101, signal);
    expect(api.listSpots).toHaveBeenCalledWith(
      { limit: 100 },
      undefined,
      signal,
    );
    expect(api.getSpot).toHaveBeenCalledWith(101, undefined, signal);
    expect(results).toHaveLength(101);
    expect(selectMapSpot(results, 101).selectedSpot).toEqual(spot(101));
  });

  it('leaves details unavailable after a 404 until another spot is chosen', async () => {
    const api = client();
    api.getSpot.mockRejectedValue(new ApiError('http', 404));
    const results = await loadMapSpots(api, 9999, signal);
    expect(selectMapSpot(results, 9999).selectedSpot).toBeUndefined();
    expect(selectMapSpot(results, 2).selectedSpot).toEqual(spot(2));
  });

  it('propagates network failures for retry', async () => {
    const api = client();
    const error = new ApiError('network');
    api.getSpot.mockRejectedValue(error);
    await expect(loadMapSpots(api, 101, signal)).rejects.toBe(error);
    api.listSpots.mockRejectedValue(error);
    await expect(loadMapSpots(api, undefined, signal)).rejects.toBe(error);
  });
});
