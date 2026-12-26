import { useEffect, useSyncExternalStore } from 'react';

import { prepareInterfaceGuide } from './interfaceGuideState';
import { createOnboardingModel } from './model';
import * as storage from './storage';

const model = createOnboardingModel(storage);
const getServerSnapshot = () => null;

async function complete() {
  await model.restore();
  if (model.getSnapshot() !== 'complete') await prepareInterfaceGuide();
  await model.complete();
}

export function useOnboarding() {
  const step = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    getServerSnapshot,
  );

  useEffect(() => {
    void model.restore();
  }, []);

  return {
    step,
    ready: step !== null,
    completed: step === 'complete',
    advance: model.advance,
    complete,
  };
}
