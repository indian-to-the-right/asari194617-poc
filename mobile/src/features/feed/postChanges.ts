import type { Post } from '@/api';

// null means a confirmed deletion. Keep only the fields affected by a vote,
// never the post body, and keep paging cursors tied to the original responses.
type Reaction = Pick<Post, 'liked' | 'like_count'>;
type Changes = ReadonlyMap<number, Reaction | null>;
type Listener = () => void;
type Session = { changes: Changes; listeners: Set<Listener> };

const sessions = new Map<string, Session>();
const empty: Changes = new Map();

export function postChangesFor(token: string | null) {
  function session() {
    return token ? sessions.get(token) : undefined;
  }

  function publish(id: number, change: Reaction | null) {
    const current = session();
    if (!current || current.changes.get(id) === null) return;
    current.changes = new Map(current.changes).set(id, change);
    current.listeners.forEach((notify) => notify());
  }

  return {
    getSnapshot: () => session()?.changes ?? empty,
    subscribe(notify: Listener) {
      if (!token) return () => {};
      const current = sessions.get(token) ?? {
        changes: empty,
        listeners: new Set<Listener>(),
      };
      sessions.set(token, current);
      current.listeners.add(notify);
      return () => {
        current.listeners.delete(notify);
        if (!current.listeners.size) sessions.delete(token);
      };
    },
    // A read started after our write can include other riders' newer votes.
    // Never let an overlapping response overwrite a later local action.
    syncCounts(posts: Post[], atStart: Changes) {
      const changes = session()?.changes;
      if (!changes?.size) return;
      for (const { id, liked, like_count } of posts) {
        const reaction = changes.get(id);
        if (
          reaction &&
          reaction === atStart.get(id) &&
          reaction.liked === liked &&
          reaction.like_count !== like_count
        ) {
          publish(id, { liked, like_count });
        }
      }
    },
    remove: (id: number) => publish(id, null),
    setLiked(post: Post, liked: boolean) {
      const reaction = session()?.changes.get(post.id) ?? post;
      if (reaction.liked === liked) return;
      publish(post.id, {
        liked,
        like_count: Math.max(0, reaction.like_count + (liked ? 1 : -1)),
      });
    },
  };
}

export function visiblePosts(posts: Post[], changes: Changes) {
  if (!changes.size) return posts;
  const visible: Post[] = [];
  for (const post of posts) {
    const reaction = changes.get(post.id);
    if (reaction === null) continue;
    visible.push(reaction ? { ...post, ...reaction } : post);
  }
  return visible;
}
