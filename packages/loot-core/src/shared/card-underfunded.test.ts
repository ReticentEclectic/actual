import { describe, expect, it } from 'vitest';

import { computeCardUnderfunded, isCardUnderfunded } from './card-underfunded';

describe('computeCardUnderfunded', () => {
  it('is Uncovered only when Payment Available meets the minimum', () => {
    const status = computeCardUnderfunded({
      uncovered: 350000,
      paymentAvailable: 8000,
      minimumPayment: 2500,
    });

    expect(status).toEqual({
      isUncovered: true,
      isShort: false,
      uncoveredAmount: 350000,
      shortfallAmount: 0,
    });
    expect(isCardUnderfunded(status)).toBe(true);
  });

  it('is Short only when Uncovered is zero and Payment Available is below the minimum', () => {
    const status = computeCardUnderfunded({
      uncovered: 0,
      paymentAvailable: 4000,
      minimumPayment: 7500,
    });

    expect(status).toEqual({
      isUncovered: false,
      isShort: true,
      uncoveredAmount: 0,
      shortfallAmount: 3500,
    });
    expect(isCardUnderfunded(status)).toBe(true);
  });

  it('is both Uncovered and Short when the balance and the minimum are unmet', () => {
    const status = computeCardUnderfunded({
      uncovered: 350000,
      paymentAvailable: 4000,
      minimumPayment: 7500,
    });

    expect(status).toEqual({
      isUncovered: true,
      isShort: true,
      uncoveredAmount: 350000,
      shortfallAmount: 3500,
    });
    expect(isCardUnderfunded(status)).toBe(true);
  });

  it('is healthy when the card is covered and meets the minimum', () => {
    const status = computeCardUnderfunded({
      uncovered: 0,
      paymentAvailable: 8000,
      minimumPayment: 2500,
    });

    expect(status).toEqual({
      isUncovered: false,
      isShort: false,
      uncoveredAmount: 0,
      shortfallAmount: 0,
    });
    expect(isCardUnderfunded(status)).toBe(false);
  });

  it('does not treat a missing or zero minimum as Short', () => {
    expect(
      computeCardUnderfunded({
        uncovered: 0,
        paymentAvailable: 0,
        minimumPayment: null,
      }).isShort,
    ).toBe(false);
    expect(
      computeCardUnderfunded({
        uncovered: 0,
        paymentAvailable: 0,
        minimumPayment: 0,
      }).isShort,
    ).toBe(false);
  });
});
