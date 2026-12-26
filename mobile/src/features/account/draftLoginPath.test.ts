import { expect, it } from 'vitest';

import { draftLoginPath } from './draftLoginPath';

const web = 'https://ride.example';
const api = 'https://api.example';
const path = '/auth/verify#token=' + 'a'.repeat(43);

it('only routes trusted email fragments through the existing sign-in screen', () => {
  for (const origin of [web, api]) {
    expect(draftLoginPath(origin + path, web, api)).toBe(path);
  }
  for (const invalid of [
    '',
    'https://other.example' + path,
    'https://a@api.example' + path,
    api + '/other' + path,
    web + path.slice(0, -1),
    web + path.replace('#', '?'),
    api + path.replace('#', '?next=other#'),
  ]) {
    expect(draftLoginPath(invalid, web, api)).toBeNull();
  }
});
