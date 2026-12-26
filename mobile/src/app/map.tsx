import { router, useLocalSearchParams } from 'expo-router';

import { MapScreen, parseMapSpotId } from '@/features/map';

export default function MapRoute() {
  const { spotId } = useLocalSearchParams<{ spotId?: string | string[] }>();

  return (
    <MapScreen
      spotId={parseMapSpotId(spotId)}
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
