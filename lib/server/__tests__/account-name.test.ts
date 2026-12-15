import { describe, it, expect } from 'vitest';
import { accountName } from '../../account-name';

describe('accountName', () => {
  it('prefers username, then first name, then full name', () => {
    expect(accountName({ username: 'caz', firstName: 'Caroline', fullName: 'Caroline B' })).toBe('caz');
    expect(accountName({ username: null, firstName: 'Caroline', fullName: 'Caroline B' })).toBe('Caroline');
    expect(accountName({ username: null, firstName: null, lastName: 'B', fullName: 'B' })).toBe('B');
  });
  it('is null when the account has no name (blank counts as none)', () => {
    expect(accountName({ username: null, firstName: '  ', fullName: null })).toBeNull();
    expect(accountName(null)).toBeNull();
  });
});
