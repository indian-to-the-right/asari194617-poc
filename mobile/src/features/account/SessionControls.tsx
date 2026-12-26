import { useSession } from '../../session';
import { ThemedText } from '../../ui';
import { AuthError } from './AuthPage';

export function LogoutNotice() {
  const { logout, user } = useSession();
  if (!logout) return null;

  if (logout.status === 'unconfirmed') {
    return (
      <AuthError
        message={
          user
            ? '前回のログアウトをサーバーで確認できませんでした。以前のログインが有効期限まで残ることがあります。'
            : 'この端末ではログアウトしました。サーバーでの完了を確認できず、以前のログインが有効期限まで残ることがあります。'
        }
      />
    );
  }
  if (logout.status === 'confirmed' && user) return null;

  return (
    <ThemedText accessibilityLiveRegion="polite" variant="small">
      {logout.status === 'pending'
        ? 'サーバーでログアウトの完了を確認しています。'
        : 'ログアウトしました。'}
    </ThemedText>
  );
}
