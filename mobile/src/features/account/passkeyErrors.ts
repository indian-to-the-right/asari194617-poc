import { ApiError, messageForError } from '../../api';

export function passkeyErrorMessage(
  error: unknown,
  action: 'create' | 'login',
) {
  const type =
    typeof error === 'object' && error !== null && 'error' in error
      ? error.error
      : undefined;
  switch (type) {
    case 'Aborted':
    case 'UserCancelled':
      return null;
    case 'NoCredentials':
    case 'RequestFailed':
      if (action === 'login')
        return 'パスキーを確認できませんでした。メールでログインしてください。';
      break;
    case 'CredentialAlreadyExists':
      return 'この端末には登録済みのパスキーがあります。';
    case 'BadConfiguration':
    case 'NotSupported':
      return 'この端末ではパスキーを使えません。メールでログインしてください。';
  }

  if (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 404) &&
    action === 'login'
  ) {
    return 'パスキーを確認できませんでした。メールでログインしてください。';
  }
  return messageForError(
    error,
    action === 'create'
      ? 'パスキーを追加できませんでした。'
      : 'パスキーでログインできませんでした。メールでログインしてください。',
  );
}
