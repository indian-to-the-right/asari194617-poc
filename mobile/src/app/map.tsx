import { router, useLocalSearchParams } from 'expo-router';

import { MapScreen } from '@/features/map';

export default function MapRoute() {
  const { spotId } = useLocalSearchParams<{ spotId?: string }>();
  const id = Number(spotId);

  return (
    <MapScreen
      spotId={Number.isSafeInteger(id) && id > 0 ? id : undefined}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/');
      }}
      onOpenSpot={(spot) =>
        router.push({ pathname: '/spots/[id]', params: { id: String(spot) } })
      }
      onRequireAccount={() => router.navigate('/account')}
    />
  );
}
