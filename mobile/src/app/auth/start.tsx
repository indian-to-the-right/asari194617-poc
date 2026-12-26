import { router } from 'expo-router';

import { AccountScreen } from '@/features/account';
import { useOnboarding } from '@/features/onboarding';

export default function AuthStartRoute() {
  const { complete } = useOnboarding();

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  async function finish() {
    await complete().catch(() => undefined);
    router.dismissTo('/');
  }

  return <AccountScreen onBack={goBack} onComplete={() => void finish()} />;
}
