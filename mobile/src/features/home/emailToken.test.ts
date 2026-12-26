import { describe, expect, it } from 'vitest';

import { emailTokenFromLink } from './emailToken';

const token = 'A_-B'.repeat(10) + 'abc';

describe('email callback URLs', () => {
  it('accepts the custom scheme query and universal link fragment', () => {
    expect(emailTokenFromLink(token, undefined)).toBe(token);
    expect(emailTokenFromLink(undefined, `token=${token}`)).toBe(token);
  });

  it('rejects duplicate, unexpected and malformed parameters', () => {
    expect(emailTokenFromLink([token, token], undefined)).toBeUndefined();
    expect(emailTokenFromLink('invalid', `token=${token}`)).toBeUndefined();
    expect(emailTokenFromLink(undefined, `unsafe=${token}`)).toBeUndefined();
    expect(emailTokenFromLink(undefined, `token=${token}&x=1`)).toBeUndefined();
    expect(emailTokenFromLink(undefined, undefined)).toBeUndefined();
  });
});
