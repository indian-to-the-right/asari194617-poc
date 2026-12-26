import { emailTokenFromLink } from '../home/emailToken';

export function draftLoginPath(
  value: string,
  webOrigin: string,
  apiBaseUrl: string,
) {
  try {
    const link = new URL(value.trim());
    if (
      (link.origin !== webOrigin &&
        link.origin !== new URL(apiBaseUrl).origin) ||
      link.pathname !== '/auth/verify' ||
      link.search ||
      link.username ||
      link.password
    )
      return null;
    const token = emailTokenFromLink(undefined, link.hash.slice(1));
    return token ? (`/auth/verify#token=${token}` as const) : null;
  } catch {
    return null;
  }
}
