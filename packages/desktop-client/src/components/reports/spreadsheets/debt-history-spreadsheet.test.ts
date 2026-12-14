import { describe, expect, it } from 'vitest';

import { buildDebtHistorySeries } from './debt-history-spreadsheet';

describe('buildDebtHistorySeries', () => {
  it('forward-fills each account and sums totals by month', () => {
    const data = buildDebtHistorySeries({
      rows: [
        { account: 'card-a', month: 202401, amount: 50000 },
        { account: 'card-a', month: 202403, amount: 30000 },
        { account: 'card-b', month: 202402, amount: 10000 },
      ],
      start: '2024-01',
      end: '2024-04',
    });

    expect(data.graphData.map(point => point.amount)).toEqual([
      50000, // Jan: A only
      60000, // Feb: A + B
      40000, // Mar: A updated + B
      40000, // Apr: forward-filled
    ]);
    expect(data.startDebt).toBe(50000);
    expect(data.currentDebt).toBe(40000);
    // Positive change = debt paid down
    expect(data.change).toBe(10000);
  });

  it('filters to selected accounts', () => {
    const data = buildDebtHistorySeries({
      rows: [
        { account: 'card-a', month: 202401, amount: 50000 },
        { account: 'card-b', month: 202401, amount: 10000 },
      ],
      start: '2024-01',
      end: '2024-01',
      accountIds: ['card-a'],
    });

    expect(data.currentDebt).toBe(50000);
  });

  it('returns zeros when there is no history', () => {
    const data = buildDebtHistorySeries({
      rows: [],
      start: '2024-01',
      end: '2024-02',
    });

    expect(data.graphData.map(point => point.amount)).toEqual([0, 0]);
    expect(data.currentDebt).toBe(0);
    expect(data.change).toBe(0);
  });
});
