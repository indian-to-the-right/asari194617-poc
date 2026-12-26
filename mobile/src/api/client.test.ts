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
const user = { id: 1, username: 'rider', display_name: 'ライダー' };
const credentials = { username: user.username, password: 'example-password' };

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

  it('registers and signs in with JSON, and adds the session token to account requests', async () => {
    const auth = { token: 'session', user };
    const fetcher = mockFetch(Response.json(auth));
    const client = createApi({ baseUrl: testOrigin, fetcher });
    const registration = {
      ...credentials,
      display_name: user.display_name,
      registration_code: 'code',
    };

    await expect(client.register(registration)).resolves.toEqual(auth);
    fetcher.mockResolvedValueOnce(Response.json(auth));
    await expect(client.login(credentials)).resolves.toEqual(auth);
    fetcher.mockResolvedValueOnce(Response.json(user));
    await expect(client.getMe(auth.token)).resolves.toEqual(user);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.logout(auth.token)).resolves.toBeUndefined();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.deleteMe(auth.token)).resolves.toBeUndefined();

    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      `${testOrigin}/v1/auth/register`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(registration),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      `${testOrigin}/v1/auth/login`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(credentials),
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      `${testOrigin}/v1/me`,
      expect.objectContaining({
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer session',
        },
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      4,
      `${testOrigin}/v1/auth/logout`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      5,
      `${testOrigin}/v1/me`,
      expect.objectContaining({ method: 'DELETE' }),
    );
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

    await client.listPosts({ spot_id: 5, limit: 10 }, token);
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
      [`${testOrigin}/v1/posts?spot_id=5&limit=10`, 'GET', undefined],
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

    await expect(api.login(credentials)).rejects.toMatchObject({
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
