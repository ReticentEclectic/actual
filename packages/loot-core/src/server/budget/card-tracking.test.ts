import {
  computeFundedCardSpend,
  computeReservedToPay,
  computeUncoveredBalance,
  excludedCategoryOverspend,
} from './card-tracking';

function funded(
  categories: Parameters<typeof computeFundedCardSpend>[0],
  tracked: string[],
) {
  return Object.fromEntries(
    computeFundedCardSpend(categories, tracked).fundedByAccount,
  );
}

function unfunded(
  categories: Parameters<typeof computeFundedCardSpend>[0],
  tracked: string[],
) {
  const result = computeFundedCardSpend(categories, tracked);
  return {
    accounts: Object.fromEntries(result.unfundedByAccount),
    categories: Object.fromEntries(result.unfundedByCategory),
  };
}

describe('computeFundedCardSpend', () => {
  it('moves fully funded category spend onto the tracked card', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -4000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 4000 });
  });

  it('only reserves the funded slice when the category is overspent', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -15000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 10000 });
  });

  it('lets untracked spend consume category capacity first', () => {
    expect(
      funded(
        [
          {
            categoryId: 'food',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { checking: -6000, card: -5000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 4000 });
  });

  it('splits leftover capacity across tracked cards in stable id order', () => {
    expect(
      funded(
        [
          {
            categoryId: 'food',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { amex: -6000, visa: -6000 },
          },
        ],
        ['visa', 'amex'],
      ),
    ).toEqual({ amex: 6000, visa: 4000 });
  });

  it('sums funded spend across categories for the same card', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -4000 },
          },
          {
            categoryId: 'food',
            budgeted: 5000,
            carryIn: 0,
            spendByAccount: { card: -3000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 7000 });
  });

  it('uses carry-in as extra category capacity', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 5000,
            spendByAccount: { card: -12000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 12000 });
  });

  it('does not reserve spend on cards that are not tracked', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -4000 },
          },
        ],
        [],
      ),
    ).toEqual({});
  });

  it('treats a tracking-off card as untracked capacity use', () => {
    expect(
      funded(
        [
          {
            categoryId: 'food',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { untracked: -7000, tracked: -5000 },
          },
        ],
        ['tracked'],
      ),
    ).toEqual({ tracked: 3000 });
  });

  it('lets same-month refunds restore capacity instead of reserving', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -4000 + 1500 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 2500 });
  });

  it('does not reserve when the category has no capacity', () => {
    expect(
      funded(
        [
          {
            categoryId: 'tech',
            budgeted: 0,
            carryIn: 0,
            spendByAccount: { card: -350000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 0 });
  });

  it('ignores income-signed (positive) amounts on the tracked card', () => {
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: 2500 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 0 });
  });
});

describe('computeFundedCardSpend unfunded slice', () => {
  it('records fully unfunded spend when the category has no capacity', () => {
    expect(
      unfunded(
        [
          {
            categoryId: 'tech',
            budgeted: 0,
            carryIn: 0,
            spendByAccount: { card: -350000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({
      accounts: { card: 350000 },
      categories: { tech: 350000 },
    });
  });

  it('splits funded reserved from unfunded overspend', () => {
    expect(
      unfunded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -15000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({
      accounts: { card: 5000 },
      categories: { clothes: 5000 },
    });
    expect(
      funded(
        [
          {
            categoryId: 'clothes',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { card: -15000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({ card: 10000 });
  });

  it('leaves checking overspend unfunded-free so it can take To Budget', () => {
    expect(
      unfunded(
        [
          {
            categoryId: 'food',
            budgeted: 10000,
            carryIn: 0,
            spendByAccount: { checking: -12000, card: -1000 },
          },
        ],
        ['card'],
      ),
    ).toEqual({
      accounts: { card: 1000 },
      categories: { food: 1000 },
    });
  });

  it('does not record unfunded spend on tracking-off cards', () => {
    expect(
      unfunded(
        [
          {
            categoryId: 'tech',
            budgeted: 0,
            carryIn: 0,
            spendByAccount: { card: -350000 },
          },
        ],
        [],
      ),
    ).toEqual({ accounts: {}, categories: {} });
  });
});

describe('excludedCategoryOverspend', () => {
  it('cancels tracked-card unfunded overspend out of next month To Budget', () => {
    expect(excludedCategoryOverspend(-350000, false, 350000)).toBe(0);
    expect(excludedCategoryOverspend(-5000, false, 5000)).toBe(0);
  });

  it('still takes To Budget for leftover that is not unfunded card spend', () => {
    expect(excludedCategoryOverspend(-3000, false, 1000)).toBe(-2000);
    expect(excludedCategoryOverspend(-350000, false, 0)).toBe(-350000);
  });

  it('leaves Rollover categories out of last-month-overspent', () => {
    expect(excludedCategoryOverspend(-350000, true, 350000)).toBe(0);
    expect(excludedCategoryOverspend(-5000, true, 0)).toBe(0);
  });
});

describe('computeUncoveredBalance', () => {
  it('is amount owed minus Payment Available', () => {
    expect(computeUncoveredBalance(-350000, 0)).toBe(350000);
    expect(computeUncoveredBalance(-15000, 10000)).toBe(5000);
    expect(computeUncoveredBalance(-33728, 42544)).toBe(0);
  });

  it('is zero when the card is in credit or fully covered', () => {
    expect(computeUncoveredBalance(0, 0)).toBe(0);
    expect(computeUncoveredBalance(100000, 0)).toBe(0);
    expect(computeUncoveredBalance(-4000, 4000)).toBe(0);
  });

  it('clamps at zero', () => {
    expect(computeUncoveredBalance(-1000, 5000)).toBe(0);
    expect(computeUncoveredBalance(25000, 0)).toBe(0);
  });
});

describe('computeReservedToPay', () => {
  it('adds this month funded spend to last month leftover', () => {
    expect(computeReservedToPay(4000, 0, 2000, 0, 0)).toBe(6000);
  });

  it('spends reserved Funded money when the card is paid', () => {
    expect(computeReservedToPay(4000, 0, 0, 0, 4000)).toBe(0);
    expect(computeReservedToPay(4000, 0, 0, 0, 1500)).toBe(2500);
  });

  it('spends carried reserved first when this month has no new funded spend', () => {
    expect(computeReservedToPay(0, 0, 4000, 0, 4000)).toBe(0);
    expect(computeReservedToPay(0, 0, 4000, 0, 2500)).toBe(1500);
  });

  it('clamps leftover at zero when payment is more than reserved', () => {
    expect(computeReservedToPay(4000, 0, 0, 0, 6000)).toBe(0);
    expect(computeReservedToPay(0, 0, 0, 0, 1000)).toBe(0);
  });

  it('includes Planned assigns in reserved and spends Funded first', () => {
    expect(computeReservedToPay(4000, 2500, 0, 0, 0)).toBe(6500);
    expect(computeReservedToPay(4000, 2500, 0, 0, 4000)).toBe(2500);
    expect(computeReservedToPay(4000, 2500, 0, 0, 5000)).toBe(1500);
    expect(computeReservedToPay(4000, 2500, 0, 0, 6500)).toBe(0);
  });

  it('carries Funded and Planned leftovers separately across months', () => {
    expect(computeReservedToPay(0, 0, 1000, 2000, 500)).toBe(2500);
    expect(computeReservedToPay(0, 0, 1000, 2000, 1500)).toBe(1500);
    expect(computeReservedToPay(0, 1000, 1000, 2000, 0)).toBe(4000);
  });
});
