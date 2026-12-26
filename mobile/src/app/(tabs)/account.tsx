import { router } from 'expo-router';

import { AccountScreen } from '@/features/account';

export default function AccountRoute() {
  return <AccountScreen onOpenRoutes={() => router.push('/routes')} />;
}
