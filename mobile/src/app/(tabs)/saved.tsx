import { router } from 'expo-router';

import { SavedScreen } from '@/features/account';

export default function SavedRoute() {
  return (
    <SavedScreen
      onOpenSpot={(id) =>
        router.push({ pathname: '/spots/[id]', params: { id: String(id) } })
      }
      onRequireAccount={() => router.navigate('/account')}
    />
  );
}
