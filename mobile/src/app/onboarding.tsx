import { router } from 'expo-router';

import { OnboardingScreen } from '@/features/onboarding';

export default function OnboardingRoute() {
  return (
    <OnboardingScreen
      onOpenRoutes={() =>
        router.push({ pathname: '/routes', params: { create: '1' } })
      }
      onOpenAccount={() => router.push('/auth/start')}
      onFinish={() => router.replace('/')}
    />
  );
}
