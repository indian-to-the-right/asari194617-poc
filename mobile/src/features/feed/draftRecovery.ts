import { isUnauthorized, type api } from '../../api';

export type DraftAction =
  | { kind: 'compose'; spotId?: number; spotName?: string }
  | { kind: 'report'; id: number; author: string };

export type Draft = {
  action: DraftAction;
  body: string;
  idempotencyKey?: string;
};

type Interrupted = {
  ownerId: number;
  draft: Draft;
  signingIn: boolean;
};

export function createDraftRecovery(
  client: Pick<typeof api, 'createPost' | 'reportPost'>,
) {
  // Only hold failed submissions for the lifetime of the app. Never store a token.
  let interrupted: Interrupted | null = null;
  let submitting = false;
  const listeners = new Set<() => void>();

  function update(next: Interrupted | null) {
    if (next === interrupted) return;
    interrupted = next;
    for (const notify of listeners) notify();
  }

  function accountChanged(userId: number | undefined) {
    if (interrupted && userId !== undefined && interrupted.ownerId !== userId) {
      update(null);
    }
  }

  async function send(ownerId: number, token: string, draft: Draft) {
    if (submitting) throw new Error('Submission in progress');
    if (
      interrupted &&
      (!interrupted.signingIn || interrupted.ownerId !== ownerId)
    ) {
      throw new Error('Sign in again to submit this draft');
    }
    submitting = true;
    const { action, body, idempotencyKey } = draft;
    try {
      const result =
        action.kind === 'compose'
          ? await client.createPost(
              { body, spot_id: action.spotId },
              token,
              idempotencyKey,
            )
          : await client.reportPost(action.id, body, token);
      update(null);
      return result;
    } catch (error) {
      if (isUnauthorized(error)) update({ ownerId, draft, signingIn: false });
      throw error;
    } finally {
      submitting = false;
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => interrupted,
    accountChanged,
    beginSignIn() {
      if (interrupted) update({ ...interrupted, signingIn: true });
    },
    discard: () => update(null),
    send,
  };
}

export function draftForReview(
  pending: Interrupted | null,
  userId: number | undefined,
) {
  return pending?.signingIn && pending.ownerId === userId
    ? pending.draft
    : null;
}
