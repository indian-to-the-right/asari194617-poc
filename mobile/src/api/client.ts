import { ApiError } from './errors';
import type {
  AccountPublic,
  AuthSession,
  DirectionEvent,
  EmailVerification,
  NewPost,
  Passkey,
  PasskeyLoginOptions,
  PasskeyRegistrationOptions,
  PasskeyRegistrationVerification,
  PasskeyVerification,
  Post,
  PostFilters,
  Registration,
  Spot,
  SpotFilters,
  SpotPhoto,
} from './types';

const productionOrigin = 'https://api.geek-poc.asari194617.com';
const apiVersion = '/v1';
const defaultTimeoutMs = 12_000;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type QueryValue = string | number | boolean | undefined;
type UnauthorizedListener = (token: string) => void;
export type Fetcher = (url: string, options?: RequestInit) => Promise<Response>;

interface RequestOptions {
  method?: Method;
  query?: SpotFilters | PostFilters | Record<string, QueryValue>;
  body?: object;
  empty?: boolean;
  anonymous?: boolean;
  idempotencyKey?: string;
  token?: string | null;
  signal?: AbortSignal;
}

interface ClientOptions {
  baseUrl?: string;
  fetcher?: Fetcher;
  timeoutMs?: number;
  onUnauthorized?: UnauthorizedListener;
}

function queryString(query: NonNullable<RequestOptions['query']> = {}): string {
  const entries = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`,
    );
  return entries.length ? `?${entries.join('&')}` : '';
}

function abortRequest(): Error {
  const error = new Error('Request cancelled');
  error.name = 'AbortError';
  return error;
}

export function createApi({
  baseUrl = productionOrigin,
  fetcher = (url, options) => fetch(url, options),
  timeoutMs = defaultTimeoutMs,
  onUnauthorized,
}: ClientOptions = {}) {
  const origin = baseUrl.trim().replace(/\/+$/, '');

  async function request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const {
      method = 'GET',
      token,
      query,
      body,
      empty,
      signal,
      idempotencyKey,
    } = options;
    if (signal?.aborted) {
      throw abortRequest();
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });

    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      cancel();
    }, timeoutMs);

    try {
      const response = await fetcher(
        `${origin}${apiVersion}${path}${queryString(query)}`,
        {
          method,
          headers,
          signal: controller.signal,
          cache: 'no-store',
          ...(options.anonymous && {
            credentials: 'omit' as const,
            referrerPolicy: 'no-referrer' as const,
          }),
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );

      if (!response.ok) {
        if (response.status === 401 && token) {
          onUnauthorized?.(token);
        }
        throw new ApiError('http', response.status);
      }

      if (empty || response.status === 204) {
        return undefined as T;
      }

      try {
        return (await response.json()) as T;
      } catch {
        throw new ApiError('invalid-response');
      }
    } catch (error) {
      if (signal?.aborted) {
        throw abortRequest();
      }
      if (timedOut) {
        throw new ApiError('timeout');
      }
      throw error instanceof ApiError ? error : new ApiError('network');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }

  return {
    baseUrl: origin,

    requestEmail(email: string) {
      return request<void>('/auth/email/request', {
        method: 'POST',
        body: { email },
        empty: true,
      });
    },
    requestEmailLink(email: string, token: string) {
      return request<void>('/auth/email/link', {
        method: 'POST',
        body: { email },
        token,
        empty: true,
      });
    },
    verifyEmail(token: string, sessionToken?: string | null) {
      return request<EmailVerification>('/auth/email/verify', {
        method: 'POST',
        body: { token },
        token: sessionToken,
      });
    },
    register(input: Registration) {
      return request<AuthSession>('/auth/register', {
        method: 'POST',
        body: input,
      });
    },
    logout(token: string) {
      return request<void>('/auth/logout', { method: 'POST', token });
    },
    logoutOthers(token: string) {
      return request<void>('/auth/logout-others', { method: 'POST', token });
    },
    getMe(token: string, signal?: AbortSignal) {
      return request<AccountPublic>('/me', { token, signal });
    },
    deleteMe(token: string) {
      return request<void>('/me', { method: 'DELETE', token });
    },

    getPasskeyRegistrationOptions(token: string) {
      return request<PasskeyRegistrationOptions>(
        '/auth/passkeys/register/options',
        { method: 'POST', token },
      );
    },
    verifyPasskeyRegistration(
      body: PasskeyRegistrationVerification,
      token: string,
    ) {
      return request<void>('/auth/passkeys/register/verify', {
        method: 'POST',
        body,
        token,
      });
    },
    getPasskeyLoginOptions() {
      return request<PasskeyLoginOptions>('/auth/passkeys/login/options', {
        method: 'POST',
      });
    },
    verifyPasskeyLogin(body: PasskeyVerification) {
      return request<AuthSession>('/auth/passkeys/login/verify', {
        method: 'POST',
        body,
      });
    },
    listPasskeys(token: string, signal?: AbortSignal) {
      return request<Passkey[]>('/auth/passkeys', { token, signal });
    },
    deletePasskey(id: number, token: string) {
      return request<void>(`/auth/passkeys/${id}`, { method: 'DELETE', token });
    },

    recordDirection(event: DirectionEvent) {
      return request<void>('/metrics/directions', {
        method: 'POST',
        body: { event },
        anonymous: true,
      });
    },
    getSearchSuggestions(signal?: AbortSignal) {
      return request<{ popular: string[] }>('/spots/search-suggestions', {
        signal,
      });
    },
    recordSearch(query: string) {
      return request<void>('/spots/search-events', {
        method: 'POST',
        body: { query },
      });
    },
    listSpots(
      query?: SpotFilters,
      token?: string | null,
      signal?: AbortSignal,
    ) {
      return request<Spot[]>('/spots', { query, token, signal });
    },
    getSpot(id: number, token?: string | null, signal?: AbortSignal) {
      return request<Spot>(`/spots/${id}`, { token, signal });
    },
    getSpotPhoto(spotId: number, maxWidth?: 400 | 960, signal?: AbortSignal) {
      return request<SpotPhoto>(`/spot-photos/${spotId}`, {
        query: { max_width: maxWidth },
        signal,
      });
    },
    setFavorite(id: number, saved: boolean, token: string) {
      return request<void>(`/spots/${id}/favorite`, {
        method: saved ? 'PUT' : 'DELETE',
        token,
      });
    },
    getStaticMap(
      spotId: number,
      dark: boolean,
      token: string,
      signal?: AbortSignal,
    ) {
      return request<{ url: string }>('/maps/static', {
        query: { spot_id: spotId, dark },
        token,
        signal,
      });
    },

    listPosts(
      query?: PostFilters,
      token?: string | null,
      signal?: AbortSignal,
    ) {
      return request<Post[]>('/posts', { query, token, signal });
    },
    createPost(input: NewPost, token: string, idempotencyKey?: string) {
      return request<Post>('/posts', {
        method: 'POST',
        body: input,
        token,
        idempotencyKey,
      });
    },
    deletePost(id: number, token: string) {
      return request<void>(`/posts/${id}`, { method: 'DELETE', token });
    },
    setLike(id: number, liked: boolean, token: string) {
      return request<void>(`/posts/${id}/like`, {
        method: liked ? 'PUT' : 'DELETE',
        token,
      });
    },
    reportPost(id: number, reason: string, token: string) {
      return request<void>(`/posts/${id}/report`, {
        method: 'POST',
        body: { reason },
        token,
      });
    },
  };
}

const unauthorizedListeners = new Set<UnauthorizedListener>();

export function subscribeUnauthorized(
  listener: UnauthorizedListener,
): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export const api = createApi({
  baseUrl: process.env.EXPO_PUBLIC_API_URL?.trim() || productionOrigin,
  onUnauthorized: (token) => {
    for (const notify of unauthorizedListeners) {
      notify(token);
    }
  },
});
