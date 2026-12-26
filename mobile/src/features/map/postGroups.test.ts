import { describe, expect, it } from 'vitest';

import type { Post } from '@/api';

import { groupPostsBySpot } from './postGroups';

function post(id: number, spot: Post['spot']): Post {
  return {
    id,
    spot,
    body: '海沿いから回りました。',
    author: { id: 1, username: 'rider', display_name: 'ライダー' },
    created_at: '2026-12-01T08:00:00Z',
    liked: false,
    like_count: 0,
  };
}

const coast = { id: 8, name: '海沿い', latitude: 37.8, longitude: 138.8 };
const cafe = { id: 3, name: '喫茶店', latitude: 37.9, longitude: 139.1 };

describe('groupPostsBySpot', () => {
  it('groups by spot ID and keeps the first appearance and post order', () => {
    const newest = post(3, coast);
    const middle = post(2, cafe);
    const oldest = post(1, coast);

    expect(groupPostsBySpot([newest, middle, oldest])).toEqual([
      {
        spot: { ...coast, markerLabel: '海沿い（投稿2件）' },
        posts: [newest, oldest],
      },
      { spot: { ...cafe, markerLabel: '喫茶店（投稿1件）' }, posts: [middle] },
    ]);
  });

  it('only accepts usable public spot coordinates', () => {
    const positions = [
      post(1, null),
      post(2, { id: 4, name: '位置なし' }),
      post(3, { ...cafe, latitude: Number.NaN }),
      post(4, { ...cafe, latitude: 91 }),
      post(5, { ...cafe, longitude: undefined }),
      post(6, { ...cafe, longitude: Infinity }),
      post(7, { ...cafe, longitude: 181 }),
    ];
    const zero = post(8, { ...coast, latitude: 0, longitude: 0 });

    expect(groupPostsBySpot(positions)).toEqual([]);
    expect(
      groupPostsBySpot([...positions, zero]).map((group) => group.posts),
    ).toEqual([[zero]]);
  });
});
