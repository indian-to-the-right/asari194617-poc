import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';

import { HomeScreen } from '@/features/home/HomeScreen';
import { useOnboarding } from '@/features/onboarding';
import { useSession } from '@/session';
import { Screen, State } from '@/ui';

export default function HomeRoute() {
  const { ready, completed, complete } = useOnboarding();
  const { status, user } = useSession();

  useEffect(() => {
    if (ready && !completed && user) {
      void complete().catch(() => undefined);
    }
  }, [ready, completed, complete, user]);

  if (!ready || (!completed && status === 'loading')) {
    return (
      <Screen scroll={false}>
        <State loading title="アプリを開いています" />
      </Screen>
    );
  }

  if (!completed && !user) return <Redirect href="/onboarding" />;

  return (
    <HomeScreen
      onOpenSpot={(id) =>
        router.push({ pathname: '/spots/[id]', params: { id: String(id) } })
      }
      onRequireAccount={() => router.navigate('/account')}
      onOpenRoutes={() => router.push('/routes')}
      onExpandPostMap={(spotId) =>
        router.push({
          pathname: '/map',
          params: {
            mode: 'posts',
            fullScreen: '1',
            ...(spotId === undefined ? {} : { spotId: String(spotId) }),
          },
        })
      }
    />
  );
}
