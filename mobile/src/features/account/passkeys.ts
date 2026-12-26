import type {
  PasskeyLoginOptions,
  PasskeyRegistrationOptions,
} from '../../api';

export async function isPasskeySupported() {
  return false;
}

export async function createPasskey(
  _options: PasskeyRegistrationOptions['options'],
): Promise<Record<string, unknown>> {
  throw new Error('Passkeys are unavailable on this platform.');
}

export async function getPasskey(
  _options: PasskeyLoginOptions['options'],
): Promise<Record<string, unknown>> {
  throw new Error('Passkeys are unavailable on this platform.');
}
