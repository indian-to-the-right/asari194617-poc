export type OnboardingStep = 'route' | 'account' | 'complete';

type OnboardingStorage = {
  read: () => Promise<string | null>;
  write: (step: OnboardingStep) => Promise<void>;
};

export function createOnboardingModel(storage: OnboardingStorage) {
  let step: OnboardingStep | null = null;
  let restoration: Promise<void> | undefined;
  let updates = Promise.resolve();
  const listeners = new Set<() => void>();

  function publish(next: OnboardingStep) {
    step = next;
    for (const listener of listeners) listener();
  }

  function restore() {
    restoration ??= storage
      .read()
      .catch(() => null)
      .then((saved) => {
        publish(saved === 'account' || saved === 'complete' ? saved : 'route');
      });
    return restoration;
  }

  function update(next: 'account' | 'complete') {
    updates = updates.then(async () => {
      await restore();
      if (step === next || step === 'complete') return;

      // Keep this session usable when the OS or browser prevents local writes.
      await storage.write(next).catch(() => undefined);
      publish(next);
    });
    return updates;
  }

  return {
    getSnapshot: () => step,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    restore,
    advance: () => update('account'),
    complete: () => update('complete'),
  };
}
