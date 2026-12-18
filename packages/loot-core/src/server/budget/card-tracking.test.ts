import { computeFundedCardSpend, computeReservedToPay } from './card-tracking';

function funded(
  categories: Parameters<typeof computeFundedCardSpend>[0],
  tracked: string[],
) {
  return Object.fromEntries(
    computeFundedCardSpend(categories, tracked).fundedByAccount,
  );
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

describe('computeReservedToPay', () => {
  it('adds this month funded spend to last month leftover', () => {
    expect(computeReservedToPay(4000, 2000, 0)).toBe(6000);
  });

  it('spends reserved Funded money when the card is paid', () => {
    expect(computeReservedToPay(4000, 0, 4000)).toBe(0);
    expect(computeReservedToPay(4000, 0, 1500)).toBe(2500);
  });

  it('spends carried reserved first when this month has no new funded spend', () => {
    expect(computeReservedToPay(0, 4000, 4000)).toBe(0);
    expect(computeReservedToPay(0, 4000, 2500)).toBe(1500);
  });

  it('clamps leftover at zero when payment is more than reserved', () => {
    expect(computeReservedToPay(4000, 0, 6000)).toBe(0);
    expect(computeReservedToPay(0, 0, 1000)).toBe(0);
  });
});
