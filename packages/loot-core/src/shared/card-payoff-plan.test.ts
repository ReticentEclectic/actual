import { describe, expect, it } from 'vitest';

import {
  amountOwedFromBalance,
  computePayoffPlan,
  dbMonthToYearMonth,
} from './card-payoff-plan';

describe('computePayoffPlan', () => {
  it('includes the current month and rounds up to cents', () => {
    expect(
      computePayoffPlan({
        amountOwed: 10000,
        targetMonth: '2026-03',
        currentMonth: '2026-01',
      }),
    ).toEqual({
      status: 'ready',
      targetMonth: '2026-03',
      monthsLeft: 3,
      monthlyPayment: 3334,
    });
  });

  it('uses the full amount owed when the target is the current month', () => {
    expect(
      computePayoffPlan({
        amountOwed: 12500,
        targetMonth: '2026-12',
        currentMonth: '2026-12',
      }),
    ).toEqual({
      status: 'ready',
      targetMonth: '2026-12',
      monthsLeft: 1,
      monthlyPayment: 12500,
    });
  });

  it('does not invent a payment when the target month has passed', () => {
    expect(
      computePayoffPlan({
        amountOwed: 12500,
        targetMonth: '2026-11',
        currentMonth: '2026-12',
      }),
    ).toEqual({
      status: 'past',
      targetMonth: '2026-11',
    });
  });

  it('rejects a month that is not YYYY-MM', () => {
    expect(
      computePayoffPlan({
        amountOwed: 12500,
        targetMonth: 'June 2018',
        currentMonth: '2026-12',
      }),
    ).toEqual({ status: 'invalid' });
    expect(
      computePayoffPlan({
        amountOwed: 12500,
        targetMonth: '2026-13',
        currentMonth: '2026-12',
      }),
    ).toEqual({ status: 'invalid' });
  });

  it('returns a zero payment when nothing is owed', () => {
    expect(
      computePayoffPlan({
        amountOwed: 0,
        targetMonth: '2027-06',
        currentMonth: '2026-12',
      }),
    ).toEqual({
      status: 'ready',
      targetMonth: '2027-06',
      monthsLeft: 7,
      monthlyPayment: 0,
    });
  });
});

describe('amountOwedFromBalance', () => {
  it('treats a credit or zero balance as nothing owed', () => {
    expect(amountOwedFromBalance(0)).toBe(0);
    expect(amountOwedFromBalance(48053)).toBe(0);
  });

  it('uses the negative card balance as the amount owed', () => {
    expect(amountOwedFromBalance(-125966)).toBe(125966);
  });
});

describe('dbMonthToYearMonth', () => {
  it('formats a stored YYYYMM month', () => {
    expect(dbMonthToYearMonth(202712)).toBe('2027-12');
  });
});
