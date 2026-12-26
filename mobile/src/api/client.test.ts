import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetcher } from './client';

import {
  api,
  ApiError,
  createApi,
  isUnauthorized,
  messageForError,
  spotCategoryNames,
  subscribeUnauthorized,
} from './index';

const testOrigin = 'https://example.test';
const user = {
  id: 1,
  username: 'rider',
  display_name: 'ライダー',
  has_email: true,
};
const email = 'rider@example.test';

function mockFetch(response: Response = Response.json({})) {
  return vi.fn<Fetcher>().mockResolvedValue(response);
}

function cancellableFetch() {
  return vi.fn<Fetcher>((_url, { signal } = {}) => {
    return new Promise((_, reject) => {
      signal?.addEventListener(
        'abort',
        () => reject(new Error('Fetch aborted')),
        { once: true },
      );
    });
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the mobile API', () => {
  it('reports only a direction event without credentials or a referrer', async () => {
    const fetcher = mockFetch(new Response(null, { status: 204 }));
    const client = createApi({ baseUrl: testOrigin, fetcher });
    await client.recordDirection('directions_failure');
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `${testOrigin}/v1/metrics/directions`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ event: 'directions_failure' }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
      }),
    );
  });

  it('uses the configured origin and encodes search parameters without adding a guest token', async () => {
    const fetcher = mockFetch(Response.json([]));
    const client = createApi({ baseUrl: ` ${testOrigin}/// `, fetcher });

    await expect(
      client.listSpots({
        q: '海 & 山',
        category: 'viewpoint',
        saved: false,
        offset: 0,
        limit: undefined,
      }),
    ).resolves.toEqual([]);
    expect(client.baseUrl).toBe(testOrigin);
    expect(fetcher).toHaveBeenCalledWith(
      `${testOrigin}/v1/spots?q=%E6%B5%B7%20%26%20%E5%B1%B1&category=viewpoint&saved=false&offset=0`,
      expect.objectContaining({
        method: 'GET',
        headers: { Accept: 'application/json' },
      }),
    );
    expect(spotCategoryNames.viewpoint).toBe('景色');
  });

  it('passes nearby coordinates and pagination to the public lists', async () => {
    const fetcher = mockFetch();
    fetcher.mockResolvedValueOnce(Response.json([]));
    fetcher.mockResolvedValueOnce(Response.json([]));
    const client = createApi({ baseUrl: testOrigin, fetcher });
    const nearby = {
      near_latitude: 37.9,
      near_longitude: 139.02,
      radius_km: 30,
    };

    await client.listSpots({ ...nearby, limit: 3 });
    await client.listPosts({ ...nearby, before_id: 10 });

    expect(
      fetcher.mock.calls.map(([url]) => url.replace(testOrigin, '')),
    ).toEqual([
      '/v1/spots?near_latitude=37.9&near_longitude=139.02&radius_km=30&limit=3',
      '/v1/posts?near_latitude=37.9&near_longitude=139.02&radius_km=30&before_id=10',
    ]);
  });

  it('requests and verifies email links and keeps registration tickets distinct from sessions', async () => {
    const auth = { token: 'session', user };
    const ticket = { registration_ticket: 'new-rider-ticket' };
    const registration = {
      ...ticket,
      username: user.username,
      display_name: user.display_name,
    };
    const fetcher = mockFetch();
    fetcher
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(Response.json(ticket))
      .mockResolvedValueOnce(Response.json(auth))
      .mockResolvedValueOnce(Response.json(auth, { status: 201 }));
    const client = createApi({ baseUrl: testOrigin, fetcher });

    await expect(client.requestEmail(email)).resolves.toBeUndefined();
    await expect(
      client.requestEmailLink(email, auth.token),
    ).resolves.toBeUndefined();
    await expect(client.verifyEmail('new-link')).resolves.toEqual(ticket);
    await expect(
      client.verifyEmail('existing-link', auth.token),
    ).resolves.toEqual(auth);
    await expect(client.register(registration)).resolves.toEqual(auth);

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.replace(testOrigin, ''),
        init?.method,
        init?.body,
        (init?.headers as Record<string, string>).Authorization,
      ]),
    ).toEqual([
      ['/v1/auth/email/request', 'POST', JSON.stringify({ email }), undefined],
      [
        '/v1/auth/email/link',
        'POST',
        JSON.stringify({ email }),
        'Bearer session',
      ],
      [
        '/v1/auth/email/verify',
        'POST',
        JSON.stringify({ token: 'new-link' }),
        undefined,
      ],
      [
        '/v1/auth/email/verify',
        'POST',
        JSON.stringify({ token: 'existing-link' }),
        'Bearer session',
      ],
      ['/v1/auth/register', 'POST', JSON.stringify(registration), undefined],
    ]);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      'Content-Type': 'application/json',
    });
  });

  it('reads, revokes, and deletes a verified account using its session token', async () => {
    const fetcher = mockFetch();
    fetcher
      .mockResolvedValueOnce(Response.json(user))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createApi({ baseUrl: testOrigin, fetcher });

    await expect(client.getMe('session')).resolves.toEqual(user);
    await expect(client.logout('session')).resolves.toBeUndefined();
    await expect(client.deleteMe('session')).resolves.toBeUndefined();

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.replace(testOrigin, ''),
        init?.method,
        (init?.headers as Record<string, string>).Authorization,
      ]),
    ).toEqual([
      ['/v1/me', 'GET', 'Bearer session'],
      ['/v1/auth/logout', 'POST', 'Bearer session'],
      ['/v1/me', 'DELETE', 'Bearer session'],
    ]);
  });

  it('requests passkey challenges, verifies credentials, and manages account passkeys', async () => {
    const auth = { token: 'session', user };
    const registrationOptions = {
      challenge_id: 'register-challenge',
      options: {
        challenge: 'challenge',
        rp: { name: 'Yorimichi', id: 'api.example.test' },
        user: {
          id: 'user-id',
          name: user.username,
          displayName: user.display_name,
        },
        pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
      },
    };
    const loginOptions = {
      challenge_id: 'login-challenge',
      options: { challenge: 'challenge', rpId: 'api.example.test' },
    };
    const registration = {
      challenge_id: 'register-challenge',
      credential: { id: 'credential-id' },
      name: 'iPhone',
    };
    const assertion = {
      challenge_id: 'login-challenge',
      credential: { id: 'credential-id' },
    };
    const passkeys = [
      { id: 17, name: 'iPhone', created_at: '2026-12-27T01:00:00Z' },
    ];
    const fetcher = mockFetch();
    fetcher
      .mockResolvedValueOnce(Response.json(registrationOptions))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json(loginOptions))
      .mockResolvedValueOnce(Response.json(auth))
      .mockResolvedValueOnce(Response.json(passkeys))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createApi({ baseUrl: testOrigin, fetcher });

    await expect(
      client.getPasskeyRegistrationOptions(auth.token),
    ).resolves.toEqual(registrationOptions);
    await expect(
      client.verifyPasskeyRegistration(registration, auth.token),
    ).resolves.toBeUndefined();
    await expect(client.getPasskeyLoginOptions()).resolves.toEqual(
      loginOptions,
    );
    await expect(client.verifyPasskeyLogin(assertion)).resolves.toEqual(auth);
    await expect(client.listPasskeys(auth.token)).resolves.toEqual(passkeys);
    await expect(client.deletePasskey(17, auth.token)).resolves.toBeUndefined();

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.replace(testOrigin, ''),
        init?.method,
        init?.body,
        (init?.headers as Record<string, string>).Authorization,
      ]),
    ).toEqual([
      [
        '/v1/auth/passkeys/register/options',
        'POST',
        undefined,
        'Bearer session',
      ],
      [
        '/v1/auth/passkeys/register/verify',
        'POST',
        JSON.stringify(registration),
        'Bearer session',
      ],
      ['/v1/auth/passkeys/login/options', 'POST', undefined, undefined],
      [
        '/v1/auth/passkeys/login/verify',
        'POST',
        JSON.stringify(assertion),
        undefined,
      ],
      ['/v1/auth/passkeys', 'GET', undefined, 'Bearer session'],
      ['/v1/auth/passkeys/17', 'DELETE', undefined, 'Bearer session'],
    ]);
  });

  it('loads anonymous spot photos and search suggestions, and records submitted queries', async () => {
    const photo = {
      url: 'https://example.test/photo',
      attributions: [{ display_name: 'A rider', uri: null, photo_uri: null }],
      google_maps_uri: 'https://maps.google.com/?cid=42',
    };
    const suggestions = { popular: ['古町'] };
    const fetcher = mockFetch();
    fetcher
      .mockResolvedValueOnce(Response.json(photo))
      .mockResolvedValueOnce(Response.json(suggestions))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createApi({ baseUrl: testOrigin, fetcher });

    await expect(client.getSpotPhoto(5, 400)).resolves.toEqual(photo);
    await expect(client.getSearchSuggestions()).resolves.toEqual(suggestions);
    await expect(client.recordSearch('古町')).resolves.toBeUndefined();

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.replace(testOrigin, ''),
        init?.method,
        init?.body,
        (init?.headers as Record<string, string>).Authorization,
      ]),
    ).toEqual([
      ['/v1/spot-photos/5?max_width=400', 'GET', undefined, undefined],
      ['/v1/spots/search-suggestions', 'GET', undefined, undefined],
      [
        '/v1/spots/search-events',
        'POST',
        JSON.stringify({ query: '古町' }),
        undefined,
      ],
    ]);
  });

  it('builds the spot and map requests, and changes favorite state with PUT and DELETE', async () => {
    const fetcher = mockFetch();
    const client = createApi({ baseUrl: testOrigin, fetcher });
    const token = 'session';
    const map = { url: 'https://maps.googleapis.com/maps/api/staticmap' };

    await client.getSpot(5);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await client.setFavorite(5, true, token);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await client.setFavorite(5, false, token);
    fetcher.mockResolvedValueOnce(Response.json(map));
    await expect(client.getStaticMap(5, true, token)).resolves.toEqual(map);
    fetcher.mockResolvedValueOnce(Response.json([]));
    await client.listSpots(undefined, null);

    expect(
      fetcher.mock.calls.map(([url, init]) => [url, init?.method]),
    ).toEqual([
      [`${testOrigin}/v1/spots/5`, 'GET'],
      [`${testOrigin}/v1/spots/5/favorite`, 'PUT'],
      [`${testOrigin}/v1/spots/5/favorite`, 'DELETE'],
      [`${testOrigin}/v1/maps/static?spot_id=5&dark=true`, 'GET'],
      [`${testOrigin}/v1/spots`, 'GET'],
    ]);
  });

  it('builds the social requests, including the report body and remove-like operation', async () => {
    const fetcher = mockFetch(Response.json([]));
    const client = createApi({ baseUrl: testOrigin, fetcher });
    const token = 'session';
    const newPost = { body: '寄り道しました。', spot_id: 5 };

    await client.listPosts(
      {
        spot_id: 5,
        limit: 10,
        located: true,
        before_id: 20,
        before_created_at: '2026-12-27T12:00:00.123456+09:00',
        after_id: 15,
        after_created_at: '2026-12-27T01:00:00Z',
      },
      token,
    );
    fetcher.mockResolvedValueOnce(
      Response.json({ id: 8, ...newPost }, { status: 201 }),
    );
    const idempotencyKey = 'd34890d4-55f2-4026-9b7d-a76ca327f1fc';
    await client.createPost(newPost, token, idempotencyKey);
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({
      'Idempotency-Key': idempotencyKey,
    });
    fetcher.mockResolvedValue(new Response(null, { status: 204 }));
    await client.setLike(8, true, token);
    await client.setLike(8, false, token);
    await client.reportPost(8, 'スパムが掲載されています。', token);
    await client.deletePost(8, token);

    expect(
      fetcher.mock.calls.map(([url, init]) => [url, init?.method, init?.body]),
    ).toEqual([
      [
        `${testOrigin}/v1/posts?spot_id=5&limit=10&located=true&before_id=20&before_created_at=2026-12-27T12%3A00%3A00.123456%2B09%3A00&after_id=15&after_created_at=2026-12-27T01%3A00%3A00Z`,
        'GET',
        undefined,
      ],
      [`${testOrigin}/v1/posts`, 'POST', JSON.stringify(newPost)],
      [`${testOrigin}/v1/posts/8/like`, 'PUT', undefined],
      [`${testOrigin}/v1/posts/8/like`, 'DELETE', undefined],
      [
        `${testOrigin}/v1/posts/8/report`,
        'POST',
        JSON.stringify({ reason: 'スパムが掲載されています。' }),
      ],
      [`${testOrigin}/v1/posts/8`, 'DELETE', undefined],
    ]);
  });

  it('reports only authenticated unauthorized responses to session listeners', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }));
    const listener = vi.fn();
    const unsubscribe = subscribeUnauthorized(listener);

    await expect(api.verifyEmail('guest-link')).rejects.toMatchObject({
      kind: 'http',
      status: 401,
    });
    expect(listener).not.toHaveBeenCalled();
    await expect(api.getMe('expired')).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalledExactlyOnceWith('expired');

    unsubscribe();
    await expect(api.getMe('once-again')).rejects.toMatchObject({
      status: 401,
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('handles cancellation before a request and during a fetch', async () => {
    const controller = new AbortController();
    const fetcher = cancellableFetch();
    const client = createApi({ fetcher });
    const request = client.listSpots({}, undefined, controller.signal);
    const rejection = expect(request).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejection;

    await expect(
      client.getSpot(5, null, controller.signal),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('times out pending requests', async () => {
    vi.useFakeTimers();
    const client = createApi({ fetcher: cancellableFetch(), timeoutMs: 100 });
    const rejection = expect(client.listSpots()).rejects.toMatchObject({
      kind: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(100);
    await rejection;
  });

  it('classifies invalid JSON and network errors without leaking raw details', async () => {
    const fetcher = mockFetch(new Response('backend-debug-details'));
    const client = createApi({ fetcher });
    await expect(client.listPosts()).rejects.toMatchObject({
      kind: 'invalid-response',
    });
    fetcher.mockRejectedValue(new Error('private request information'));
    await expect(client.listPosts()).rejects.toMatchObject({
      kind: 'network',
      message: 'network',
    });
  });

  it('gives localized error messages with an actionable caller fallback', () => {
    expect(messageForError(new ApiError('http', 422))).toBe(
      '入力内容を確認してください。',
    );
    expect(
      messageForError(new ApiError('http', 500), '再表示してください。'),
    ).toBe('再表示してください。');
    expect(messageForError(new ApiError('http', 429))).toContain(
      '少し時間をおいて',
    );
    expect(messageForError(new ApiError('invalid-response'))).toContain(
      '応答を読み取れません',
    );
    expect(messageForError(new ApiError('network'))).toContain(
      '接続を確認してください',
    );
    expect(messageForError(new ApiError('timeout'))).toContain(
      '時間がかかっています',
    );
    expect(messageForError(new Error('private details'))).toBe(
      '操作を完了できませんでした。もう一度お試しください。',
    );
    expect(isUnauthorized(new ApiError('http', 401))).toBe(true);
    expect(isUnauthorized(new ApiError('http', 403))).toBe(false);
    expect(isUnauthorized('401')).toBe(false);
  });
});
