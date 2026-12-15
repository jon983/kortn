import { describe, it, expect } from 'vitest';
import { isAdmin } from '../../admin';

describe('isAdmin', () => {
  it('matches ids in a comma-separated list, ignoring spaces', () => {
    expect(isAdmin('user_a', 'user_a, user_b')).toBe(true);
    expect(isAdmin('user_b', 'user_a,user_b')).toBe(true);
    expect(isAdmin('user_c', 'user_a,user_b')).toBe(false);
  });
  it('is false when nothing is configured', () => {
    expect(isAdmin('user_a', undefined)).toBe(false);
    expect(isAdmin('user_a', '')).toBe(false);
    expect(isAdmin('', ' , ')).toBe(false);
  });
});
