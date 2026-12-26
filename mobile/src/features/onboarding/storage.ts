import AsyncStorage from '@react-native-async-storage/async-storage';

import type { OnboardingStep } from './model';

const key = 'yorimichi-ride.onboarding-v1';

export function read() {
  return AsyncStorage.getItem(key);
}

export function write(step: OnboardingStep) {
  return AsyncStorage.setItem(key, step);
}
