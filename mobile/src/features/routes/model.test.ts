import { describe, expect, it } from 'vitest';

import { directionsUrl, routeFieldLimits, validateRouteDraft } from './model';

const route = {
  label: '海沿いを走る',
  origin: '長岡駅',
  destination: '寺泊魚の市場通り',
};

describe('validateRouteDraft', () => {
  it('normalizes whitespace and accepts names, addresses, and coordinates', () => {
    const result = validateRouteDraft({
      label: '  海沿いを走る　',
      origin: '新潟県\n長岡市',
      destination: '３７．６４２６， １３８．７６７３',
    });

    expect(result.errors).toEqual({});
    expect(result.draft).toEqual({
      label: route.label,
      origin: '新潟県 長岡市',
      destination: '37.6426,138.7673',
    });
    expect(
      validateRouteDraft({
        ...route,
        origin: '-90,180',
        destination: '90,-180',
      }).errors,
    ).toEqual({});
  });

  it('repairs interrupted text input without changing valid emoji', () => {
    const { draft } = validateRouteDraft({
      ...route,
      origin: '新潟 🏍️\uD83D',
    });
    const url = new URL(directionsUrl(draft));

    expect(url.searchParams.get('origin')).toBe('新潟 🏍️�');
  });

  it('validates all required values and their limits', () => {
    expect(
      Object.keys(
        validateRouteDraft({ label: ' ', origin: '', destination: '　' })
          .errors,
      ),
    ).toEqual(['label', 'origin', 'destination']);
    expect(
      Object.keys(
        validateRouteDraft({
          label: '名'.repeat(routeFieldLimits.label + 1),
          origin: '新'.repeat(routeFieldLimits.origin + 1),
          destination: '潟'.repeat(routeFieldLimits.destination + 1),
        }).errors,
      ),
    ).toEqual(['label', 'origin', 'destination']);
  });

  it('rejects latitude or longitude outside their valid ranges', () => {
    expect(
      validateRouteDraft({
        ...route,
        origin: '91,140',
        destination: '-40,-181',
      }).errors,
    ).toEqual({
      origin: '緯度は−90〜90、経度は−180〜180で入力してください。',
      destination: '緯度は−90〜90、経度は−180〜180で入力してください。',
    });
  });
});

describe('directionsUrl', () => {
  it('encodes Japan road directions without interpolating user query parameters', () => {
    const destination = '37.6426,138.7673';
    const origin = '長岡駅 &travelmode=walking + #?';
    const url = new URL(directionsUrl({ origin, destination }));

    expect(url.origin).toBe('https://www.google.com');
    expect(url.pathname).toBe('/maps/dir/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: '1',
      origin,
      destination,
      travelmode: 'driving',
    });
    expect(url.hash).toBe('');
  });

  it('stays within the Maps URLs size limit for valid Japanese inputs', () => {
    const { draft, errors } = validateRouteDraft({
      ...route,
      origin: '出'.repeat(routeFieldLimits.origin),
      destination: '着'.repeat(routeFieldLimits.destination),
    });

    expect(errors).toEqual({});
    expect(directionsUrl(draft).length).toBeLessThanOrEqual(2048);
  });
});
