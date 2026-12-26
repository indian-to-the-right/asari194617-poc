import { router } from 'expo-router';

import { Screen, State } from '@/ui';

export default function NotFoundRoute() {
  return (
    <Screen>
      <State
        title="ページが見つかりませんでした"
        actionLabel="スポットを探す"
        onAction={() => router.replace('/')}
      />
    </Screen>
  );
}
