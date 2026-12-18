import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_TYPES,
  DEFAULT_ACCOUNT_TYPE,
  isAccountType,
  normalizeAccountType,
} from './account-types';

describe('account types', () => {
  it('keeps the stored values from the old type picker', () => {
    expect(ACCOUNT_TYPES).toEqual([
      'checking',
      'savings',
      'credit',
      'investment',
      'mortgage',
      'debt',
      'other',
    ]);
    expect(DEFAULT_ACCOUNT_TYPE).toBe('checking');
  });

  it('accepts only those stored values', () => {
    expect(isAccountType('checking')).toBe(true);
    expect(isAccountType('credit')).toBe(true);
    expect(isAccountType('loan')).toBe(false);
    expect(isAccountType('')).toBe(false);
    expect(isAccountType(null)).toBe(false);
  });

  it('treats empty type as unset and rejects unknown values', () => {
    expect(normalizeAccountType(undefined)).toBeNull();
    expect(normalizeAccountType(null)).toBeNull();
    expect(normalizeAccountType('')).toBeNull();
    expect(normalizeAccountType('savings')).toBe('savings');
    expect(() => normalizeAccountType('loan')).toThrow('Invalid account type');
  });
});
