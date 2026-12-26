import { describe, expect, it } from 'vitest';

import { ApiError } from '../../api';
import { passkeyErrorMessage } from './passkeyErrors';

describe('passkey error messages', () => {
  it.each(['UserCancelled', 'Aborted'])(
    'leaves the email form available after %s',
    (error) => {
      expect(passkeyErrorMessage({ error }, 'login')).toBeNull();
    },
  );

  it.each([
    { error: 'NoCredentials' },
    { error: 'RequestFailed' },
    new ApiError('http', 401),
  ])('directs unavailable credentials to email login', (error) => {
    expect(passkeyErrorMessage(error, 'login')).toContain(
      'メールでログインしてください',
    );
  });

  it('keeps a failed enrollment distinct from a failed login', () => {
    expect(passkeyErrorMessage({ error: 'RequestFailed' }, 'create')).toBe(
      'パスキーを追加できませんでした。',
    );
    expect(
      passkeyErrorMessage({ error: 'CredentialAlreadyExists' }, 'create'),
    ).toContain('登録済み');
  });

  it('uses localized errors without showing native messages', () => {
    expect(
      passkeyErrorMessage(
        { error: 'BadConfiguration', message: 'internal details' },
        'login',
      ),
    ).toBe('この端末ではパスキーを使えません。メールでログインしてください。');
    expect(passkeyErrorMessage(new ApiError('network'), 'create')).toContain(
      '通信できませんでした',
    );
  });
});
