import { router } from 'expo-router';

import { DiscoverScreen } from '@/features/discover';

export default function DiscoverRoute() {
  return (
    <DiscoverScreen
      onOpenSpot={(id) =>
        router.push({ pathname: '/spots/[id]', params: { id: String(id) } })
      }
      onOpenMap={() => router.navigate('/map')}
      onRequireAccount={() => router.navigate('/account')}
    />
  );
}
