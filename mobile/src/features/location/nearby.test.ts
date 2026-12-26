import { describe, expect, it } from 'vitest';

import { nearbyQuery } from './nearby';

describe('nearby search coordinates', () => {
  it('rounds current coordinates to two decimals before constructing a request', () => {
    expect(nearbyQuery({ latitude: 37.91527, longitude: 139.06311 })).toEqual({
      near_latitude: 37.92,
      near_longitude: 139.06,
      radius_km: 30,
    });
    expect(nearbyQuery({ latitude: -0.001, longitude: 179.999 })).toEqual({
      near_latitude: 0,
      near_longitude: 180,
      radius_km: 30,
    });
  });

  it.each([
    null,
    undefined,
    { latitude: Number.NaN, longitude: 0 },
    { latitude: 0, longitude: Number.POSITIVE_INFINITY },
    { latitude: 91, longitude: 0 },
    { latitude: -91, longitude: 0 },
    { latitude: 0, longitude: 181 },
    { latitude: 0, longitude: -181 },
  ])(
    'excludes absent or invalid locations from a nearby request',
    (position) => {
      expect(nearbyQuery(position)).toBeUndefined();
    },
  );
});
