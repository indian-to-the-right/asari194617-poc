import { router, useLocalSearchParams } from 'expo-router';

import { MapScreen, parseMapSpotId, PostMapPane } from '@/features/map';

export default function MapRoute() {
  const { spotId, mode, fullScreen } = useLocalSearchParams<{
    spotId?: string | string[];
    mode?: string;
    fullScreen?: string;
  }>();

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  function openSpot(spot: number) {
    router.push({ pathname: '/spots/[id]', params: { id: String(spot) } });
  }

  if (mode === 'posts') {
    return (
      <PostMapPane
        initialSpotId={parseMapSpotId(spotId) ?? undefined}
        initiallyFullScreen={fullScreen === '1'}
        onBack={goBack}
        onOpenSpot={openSpot}
      />
    );
  }

  return (
    <MapScreen
      spotId={parseMapSpotId(spotId)}
      onBack={goBack}
      onOpenSpot={openSpot}
      onRequireAccount={() => router.navigate('/account')}
    />
  );
}
