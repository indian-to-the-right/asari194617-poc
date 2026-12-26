import { describe, expect, it, vi } from 'vitest';

import { ApiError, type Post } from '../../api';
import {
  createDraftRecovery,
  draftForReview,
  type Draft,
} from './draftRecovery';

const compose: Draft = {
  action: { kind: 'compose', spotId: 42, spotName: '海辺のカフェ' },
  body: '海沿いを走りました。',
  idempotencyKey: '609342a8-1f01-4530-8fb3-e2b880418a1b',
};
const report: Draft = {
  action: { kind: 'report', id: 27, author: 'ライダー' },
  body: '報告の理由です。',
};

function fixture(draft: Draft, failure = new ApiError('http', 401)) {
  const created: Post = {
    id: 10,
    author: { id: 5, username: 'rider', display_name: 'ライダー' },
    body: compose.body,
    spot: { id: 42, name: '海辺のカフェ' },
    created_at: '2026-12-01T08:00:00Z',
    liked: false,
    like_count: 0,
  };
  const client = {
    createPost: vi.fn(async () => created),
    reportPost: vi.fn(async () => {}),
  };
  const request =
    draft.action.kind === 'compose' ? client.createPost : client.reportPost;
  request.mockRejectedValueOnce(failure);
  const recovery = createDraftRecovery(client);
  return { recovery, request, client, created };
}

describe.each([compose, report])('recovering $action.kind', (draft) => {
  it('requires reauthentication, then restores the original target and prevents duplicate retries', async () => {
    const { recovery, request, client, created } = fixture(draft);
    const listener = vi.fn();
    const unsubscribe = recovery.subscribe(listener);
    await expect(recovery.send(5, 'expired', draft)).rejects.toMatchObject({
      status: 401,
    });
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    expect(draftForReview(recovery.getSnapshot(), 5)).toBeNull();
    recovery.accountChanged(undefined);
    recovery.beginSignIn();
    expect(draftForReview(recovery.getSnapshot(), undefined)).toBeNull();
    expect(draftForReview(recovery.getSnapshot(), 8)).toBeNull();
    recovery.accountChanged(5);
    const restored = draftForReview(recovery.getSnapshot(), 5);
    expect(restored).toEqual(draft);
    expect(request).toHaveBeenCalledTimes(1);

    const resend = recovery.send(5, 'new', restored!);
    await expect(recovery.send(5, 'new', restored!)).rejects.toThrow(
      'in progress',
    );
    const result = await resend;
    expect(request).toHaveBeenCalledTimes(2);
    if (draft.action.kind === 'compose') {
      expect(result).toBe(created);
      expect(client.createPost).toHaveBeenNthCalledWith(
        1,
        { body: draft.body, spot_id: 42 },
        'expired',
        draft.idempotencyKey,
      );
      expect(client.createPost).toHaveBeenNthCalledWith(
        2,
        { body: draft.body, spot_id: 42 },
        'new',
        draft.idempotencyKey,
      );
      expect(client.reportPost).not.toHaveBeenCalled();
    } else {
      expect(client.reportPost).toHaveBeenLastCalledWith(27, draft.body, 'new');
      expect(client.createPost).not.toHaveBeenCalled();
    }
    expect(recovery.getSnapshot()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('never exposes or sends the draft on another account', async () => {
    const { recovery, request } = fixture(draft);
    await expect(recovery.send(5, 'expired', draft)).rejects.toMatchObject({
      status: 401,
    });
    recovery.beginSignIn();
    await expect(recovery.send(9, 'other', draft)).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
    recovery.accountChanged(9);
    recovery.accountChanged(5);
    expect(recovery.getSnapshot()).toBeNull();
  });

  it('clears the draft on explicit discard', async () => {
    const { recovery } = fixture(draft);
    await expect(recovery.send(5, 'expired', draft)).rejects.toMatchObject({
      status: 401,
    });
    recovery.discard();
    recovery.beginSignIn();
    recovery.accountChanged(5);
    expect(recovery.getSnapshot()).toBeNull();
  });

  it('requires another sign-in if the retry expires too', async () => {
    const { recovery, request } = fixture(draft);
    await expect(recovery.send(5, 'expired', draft)).rejects.toMatchObject({
      status: 401,
    });
    recovery.beginSignIn();
    request.mockRejectedValueOnce(new ApiError('http', 401));
    await expect(recovery.send(5, 'new', draft)).rejects.toMatchObject({
      status: 401,
    });
    expect(draftForReview(recovery.getSnapshot(), 5)).toBeNull();
    expect(recovery.getSnapshot()?.signingIn).toBe(false);
  });

  it('leaves a network failure with the original editor', async () => {
    const { recovery } = fixture(draft, new ApiError('network'));
    await expect(recovery.send(5, 'valid', draft)).rejects.toMatchObject({
      kind: 'network',
    });
    expect(recovery.getSnapshot()).toBeNull();
  });
});
