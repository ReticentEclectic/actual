import { describe, expect, it } from 'vitest';

import {
  canToggleCreditCardTracking,
  isCreditCardAccount,
  isCreditCardTrackingEnabled,
} from './account-tracking';

describe('isCreditCardAccount', () => {
  it('is true only when the stored account type is credit', () => {
    expect(isCreditCardAccount({ type: 'credit' })).toBe(true);
    expect(isCreditCardAccount({ type: 'checking' })).toBe(false);
    expect(isCreditCardAccount({ type: 'savings' })).toBe(false);
    expect(isCreditCardAccount({ type: 'loan' })).toBe(false);
    expect(isCreditCardAccount({})).toBe(false);
    expect(isCreditCardAccount(undefined)).toBe(false);
  });
});

describe('isCreditCardTrackingEnabled', () => {
  it('is off when tracking is unset or explicitly off', () => {
    expect(isCreditCardTrackingEnabled(undefined)).toBe(false);
    expect(
      isCreditCardTrackingEnabled({
        type: 'credit',
        debt_tracking: 0,
        offbudget: 0,
      }),
    ).toBe(false);
    expect(
      isCreditCardTrackingEnabled({
        type: 'credit',
        debt_tracking: false,
        offbudget: 0,
      }),
    ).toBe(false);
  });

  it('is on for an on-budget card with tracking enabled', () => {
    expect(
      isCreditCardTrackingEnabled({
        type: 'credit',
        debt_tracking: 1,
        offbudget: 0,
      }),
    ).toBe(true);
    expect(
      isCreditCardTrackingEnabled({
        type: 'credit',
        debt_tracking: true,
        offbudget: false,
      }),
    ).toBe(true);
  });

  it('stays off for checking, savings, and off-budget accounts even if the flag is set', () => {
    expect(
      isCreditCardTrackingEnabled({
        type: 'checking',
        debt_tracking: 1,
        offbudget: 0,
      }),
    ).toBe(false);
    expect(
      isCreditCardTrackingEnabled({
        type: 'savings',
        debt_tracking: 1,
        offbudget: 0,
      }),
    ).toBe(false);
    expect(
      isCreditCardTrackingEnabled({
        type: 'credit',
        debt_tracking: 1,
        offbudget: 1,
      }),
    ).toBe(false);
  });
});

describe('canToggleCreditCardTracking', () => {
  it('is available on open on-budget credit cards', () => {
    expect(
      canToggleCreditCardTracking({
        type: 'credit',
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(true);
  });

  it('is hidden for checking, savings, closed cards, and off-budget accounts', () => {
    expect(
      canToggleCreditCardTracking({
        type: 'checking',
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        type: 'savings',
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        type: 'credit',
        offbudget: 0,
        closed: 1,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        type: 'credit',
        offbudget: 1,
        closed: 0,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        type: '',
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(false);
  });
});
