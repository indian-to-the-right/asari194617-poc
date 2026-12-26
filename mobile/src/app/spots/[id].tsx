import { router, useLocalSearchParams } from 'expo-router';

import { SpotDetailScreen } from '@/features/detail';
import { Screen, State } from '@/ui';

export default function SpotRoute() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id);
  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  if (!Number.isSafeInteger(id) || id < 1) {
    return (
      <Screen>
        <State
          title="スポットが見つかりませんでした"
          actionLabel="戻る"
          onAction={goBack}
        />
      </Screen>
    );
  }

  return (
    <SpotDetailScreen
      id={id}
      onBack={goBack}
      onOpenMap={(spotId) =>
        router.dismissTo({
          pathname: '/map',
          params: { spotId: String(spotId) },
        })
      }
      onRequireAccount={() => router.dismissTo('/account')}
    />
  );
}
