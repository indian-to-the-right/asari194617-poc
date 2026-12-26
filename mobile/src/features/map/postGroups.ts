import type { Post } from '@/api';

import type { MapPoint } from './types';

export type PostGroup = { spot: MapPoint; posts: Post[] };

export function groupPostsBySpot(posts: Post[]): PostGroup[] {
  const groups = new Map<number, PostGroup>();

  for (const post of posts) {
    const spot = post.spot;
    if (!spot) continue;
    const { id, name, latitude, longitude } = spot;
    if (
      typeof latitude !== 'number' ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    ) {
      continue;
    }

    const existing = groups.get(id);
    if (existing) {
      existing.posts.push(post);
    } else {
      groups.set(id, {
        spot: { id, name, latitude, longitude },
        posts: [post],
      });
    }
  }

  return Array.from(groups.values(), ({ spot, posts: groupPosts }) => ({
    spot: {
      ...spot,
      markerLabel: `${spot.name}（投稿${groupPosts.length}件）`,
    },
    posts: groupPosts,
  }));
}
