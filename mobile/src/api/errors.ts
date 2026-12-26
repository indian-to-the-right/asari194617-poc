type ApiFailure = 'http' | 'network' | 'timeout' | 'invalid-response';

export class ApiError extends Error {
  constructor(
    readonly kind: ApiFailure,
    readonly status: number | null = null,
  ) {
    super(status === null ? kind : `HTTP ${status}`);
    this.name = 'ApiError';
  }
}

const statusMessages: Record<number, string> = {
  400: '入力内容を確認してください。',
  401: 'ログイン情報を確認してください。',
  403: 'この操作は許可されていません。',
  404: '指定した情報が見つかりません。',
  409: '同じ情報がすでに登録されています。',
  422: '入力内容を確認してください。',
  429: '少し時間をおいてから、もう一度お試しください。',
  503: '現在サービスに接続できません。',
};

export function messageForError(
  error: unknown,
  fallback = '操作を完了できませんでした。もう一度お試しください。',
): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }

  switch (error.kind) {
    case 'network':
      return '通信できませんでした。接続を確認してください。';
    case 'timeout':
      return '通信に時間がかかっています。もう一度お試しください。';
    case 'invalid-response':
      return 'サーバーからの応答を読み取れませんでした。';
    case 'http':
      return (
        (error.status === null ? undefined : statusMessages[error.status]) ??
        fallback
      );
  }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
