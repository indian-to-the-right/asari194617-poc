import { router, useLocalSearchParams } from 'expo-router';

import { RoutesScreen } from '@/features/routes';

export default function RoutesRoute() {
  const { create } = useLocalSearchParams<{ create?: string }>();

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  return (
    <RoutesScreen
      onBack={goBack}
      initiallyCreating={create === '1'}
      onDone={create === '1' ? goBack : undefined}
    />
  );
}
