import { NativeModules, Platform } from 'react-native';
import type {
  PasskeyCreateRequest,
  PasskeyGetRequest,
} from 'react-native-passkey';

import type {
  PasskeyLoginOptions,
  PasskeyRegistrationOptions,
} from '../../api';

export async function isPasskeySupported() {
  if (Platform.OS !== 'ios' || !NativeModules.Passkey) return false;
  try {
    const { Passkey } = await import('react-native-passkey');
    return Passkey.isSupported();
  } catch {
    // The module is absent in Expo Go and builds without the native dependency.
    return false;
  }
}

export async function createPasskey(
  options: PasskeyRegistrationOptions['options'],
) {
  const { Passkey } = await import('react-native-passkey');
  const { id, rawId, response } = await Passkey.create(
    options as PasskeyCreateRequest,
  );
  return {
    id,
    rawId: rawId || id,
    type: 'public-key',
    response: {
      clientDataJSON: response.clientDataJSON,
      attestationObject: response.attestationObject,
      transports: response.transports,
    },
  };
}

export async function getPasskey(options: PasskeyLoginOptions['options']) {
  const { Passkey } = await import('react-native-passkey');
  const { id, rawId, response } = await Passkey.get(
    options as PasskeyGetRequest,
  );
  return {
    id,
    rawId: rawId || id,
    type: 'public-key',
    response: {
      clientDataJSON: response.clientDataJSON,
      authenticatorData: response.authenticatorData,
      signature: response.signature,
      userHandle: response.userHandle,
    },
  };
}
