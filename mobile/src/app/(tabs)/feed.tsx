import { router } from 'expo-router';

import { FeedScreen } from '@/features/feed';

export default function FeedRoute() {
  return (
    <FeedScreen
      onOpenSpot={(id) =>
        router.push({ pathname: '/spots/[id]', params: { id: String(id) } })
      }
      onRequireAccount={() => router.navigate('/account')}
    />
  );
}
