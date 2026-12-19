import { describe, expect, it } from 'vitest';

import { computeCardUnderfunded, isCardUnderfunded } from './card-underfunded';

describe('computeCardUnderfunded', () => {
  it('is Uncovered when Payment Available does not cover the amount owed', () => {
    const status = computeCardUnderfunded({
      uncovered: 350000,
    });

    expect(status).toEqual({
      isUncovered: true,
      uncoveredAmount: 350000,
    });
    expect(isCardUnderfunded(status)).toBe(true);
  });

  it('is healthy when Uncovered is zero', () => {
    const status = computeCardUnderfunded({
      uncovered: 0,
    });

    expect(status).toEqual({
      isUncovered: false,
      uncoveredAmount: 0,
    });
    expect(isCardUnderfunded(status)).toBe(false);
  });

  it('treats a negative Uncovered value as zero', () => {
    expect(computeCardUnderfunded({ uncovered: -100 }).isUncovered).toBe(false);
  });
});
