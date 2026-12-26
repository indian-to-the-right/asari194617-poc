const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function emailTokenFromLink(
  query: unknown,
  fragment: unknown,
): string | undefined {
  if (typeof query === 'string' && tokenPattern.test(query)) return query;
  if (
    query !== undefined ||
    typeof fragment !== 'string' ||
    !fragment.startsWith('token=')
  ) {
    return undefined;
  }

  const token = fragment.slice('token='.length);
  return tokenPattern.test(token) ? token : undefined;
}
