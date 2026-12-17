import { describe, expect, it } from 'vitest';

import {
  canToggleCreditCardTracking,
  isCreditCardTrackingEnabled,
} from './account-tracking';

describe('isCreditCardTrackingEnabled', () => {
  it('is off when tracking is unset or explicitly off', () => {
    expect(isCreditCardTrackingEnabled(undefined)).toBe(false);
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: 0, offbudget: 0 }),
    ).toBe(false);
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: false, offbudget: 0 }),
    ).toBe(false);
  });

  it('is on for an on-budget card with tracking enabled', () => {
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: 1, offbudget: 0 }),
    ).toBe(true);
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: true, offbudget: false }),
    ).toBe(true);
  });

  it('stays off for off-budget accounts even if the flag is set', () => {
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: 1, offbudget: 1 }),
    ).toBe(false);
    expect(
      isCreditCardTrackingEnabled({ debt_tracking: true, offbudget: true }),
    ).toBe(false);
  });
});

describe('canToggleCreditCardTracking', () => {
  it('is available on open on-budget accounts', () => {
    expect(
      canToggleCreditCardTracking({
        offbudget: 0,
        closed: 0,
      }),
    ).toBe(true);
  });

  it('is hidden for off-budget and closed accounts', () => {
    expect(
      canToggleCreditCardTracking({
        offbudget: 1,
        closed: 0,
      }),
    ).toBe(false);
    expect(
      canToggleCreditCardTracking({
        offbudget: 0,
        closed: 1,
      }),
    ).toBe(false);
  });
});
