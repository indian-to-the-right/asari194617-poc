import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { createInterfaceGuideModel } from './guideModel';

const key = 'yorimichi-ride.interface-guide-v1';
const model = createInterfaceGuideModel({
  read: () => AsyncStorage.getItem(key),
  write: (progress) => AsyncStorage.setItem(key, progress),
});
const getServerSnapshot = () => 'loading' as const;

export const prepareInterfaceGuide = model.prepare;
export const finishInterfaceGuide = model.finish;

export function replayInterfaceGuide() {
  void model.replay();
}

export function useInterfaceGuideState() {
  const state = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    getServerSnapshot,
  );
  useEffect(() => {
    void model.restore();
  }, []);
  return state;
}
