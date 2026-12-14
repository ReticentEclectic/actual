import { beforeEach, describe, expect, it } from 'vitest';

import * as db from '#server/db';

import {
  clampTrackedDebt,
  debtHistoryId,
  getDebtHistory,
  maxTrackedDebtForBalance,
  setTrackedDebt,
  toDbMonth,
  upsertDebtHistory,
} from './debt';

describe('maxTrackedDebtForBalance', () => {
  it('returns the absolute owed amount for a negative balance', () => {
    expect(maxTrackedDebtForBalance(-25000)).toBe(25000);
  });

  it('returns 0 for a zero or positive balance', () => {
    expect(maxTrackedDebtForBalance(0)).toBe(0);
    expect(maxTrackedDebtForBalance(5000)).toBe(0);
  });
});

describe('clampTrackedDebt', () => {
  it('keeps a proposed value within the owed balance', () => {
    expect(clampTrackedDebt(10000, -25000)).toBe(10000);
  });

  it('clamps above the owed balance down to max(0, -balance)', () => {
    expect(clampTrackedDebt(30000, -25000)).toBe(25000);
  });

  it('clamps negative proposals to 0', () => {
    expect(clampTrackedDebt(-100, -25000)).toBe(0);
  });

  it('forces tracked debt to 0 when the account is not in debt', () => {
    expect(clampTrackedDebt(5000, 0)).toBe(0);
    expect(clampTrackedDebt(5000, 1000)).toBe(0);
  });

  it('allows tracked debt equal to the full owed balance', () => {
    expect(clampTrackedDebt(25000, -25000)).toBe(25000);
  });
});

describe('debtHistoryId / toDbMonth', () => {
  it('builds the {YYYYMM}-{accountId} id from a YYYY-MM month', () => {
    expect(debtHistoryId('2024-01', 'card')).toBe('202401-card');
    expect(toDbMonth('2024-01')).toBe(202401);
  });

  it('accepts an integer YYYYMM month', () => {
    expect(debtHistoryId(202402, 'card')).toBe('202402-card');
  });
});

describe('debt tracking schema columns', () => {
  beforeEach(global.emptyDatabase());

  it('persists debt_tracking and clamped tracked_debt on accounts', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
    });

    const balance = -15000;
    const trackedDebt = clampTrackedDebt(20000, balance);

    await db.updateAccount({
      id: accountId,
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: trackedDebt,
    });

    const account = await db.getAccount(accountId);
    expect(account?.debt_tracking).toBe(1);
    expect(account?.tracked_debt).toBe(15000);
  });

  it('creates debt_history, debt_budgets, and debt_account_meta rows', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
    });

    await db.insert('debt_history', {
      id: `202401-${accountId}`,
      account: accountId,
      month: 202401,
      amount: 5000,
    });
    await db.insert('debt_budgets', {
      id: `202401-${accountId}`,
      month: 202401,
      account: accountId,
      amount: 3000,
    });
    await db.insert('debt_account_meta', {
      id: accountId,
      minimum_payment: 2500,
      minimum_payment_month: 202401,
      tombstone: 0,
    });

    const history = await db.first<{ amount: number }>(
      'SELECT amount FROM debt_history WHERE id = ?',
      [`202401-${accountId}`],
    );
    const budget = await db.first<{ amount: number }>(
      'SELECT amount FROM debt_budgets WHERE id = ?',
      [`202401-${accountId}`],
    );
    const meta = await db.first<{ minimum_payment: number }>(
      'SELECT minimum_payment FROM debt_account_meta WHERE id = ?',
      [accountId],
    );

    expect(history?.amount).toBe(5000);
    expect(budget?.amount).toBe(3000);
    expect(meta?.minimum_payment).toBe(2500);
  });
});

describe('debt_history snapshotting', () => {
  beforeEach(global.emptyDatabase());

  it('upsertDebtHistory inserts then updates the same month id', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
    });

    await upsertDebtHistory({
      accountId,
      month: '2024-01',
      amount: 5000,
    });
    await upsertDebtHistory({
      accountId,
      month: '2024-01',
      amount: 7500,
    });

    const rows = await getDebtHistory(accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: '202401-card',
      account: accountId,
      month: 202401,
      amount: 7500,
    });
  });

  it('setTrackedDebt clamps, writes tracked_debt, and snapshots history', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
    });

    const written = await setTrackedDebt({
      accountId,
      amount: 20000,
      balance: -15000,
      month: '2024-03',
    });

    expect(written).toBe(15000);

    const account = await db.getAccount(accountId);
    expect(account?.tracked_debt).toBe(15000);

    const history = await getDebtHistory(accountId, '2024-03');
    expect(history).toEqual([
      {
        id: '202403-card',
        account: accountId,
        month: 202403,
        amount: 15000,
      },
    ]);
  });

  it('records a multi-month sequence and keeps prior months stable', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
    });

    await setTrackedDebt({
      accountId,
      amount: 10000,
      balance: -50000,
      month: '2024-01',
    });
    await setTrackedDebt({
      accountId,
      amount: 18000,
      balance: -50000,
      month: '2024-02',
    });
    await setTrackedDebt({
      accountId,
      amount: 12000,
      balance: -40000,
      month: '2024-03',
    });

    // Re-mutate an earlier month: later months must stay unchanged.
    await setTrackedDebt({
      accountId,
      amount: 9000,
      balance: -50000,
      month: '2024-01',
    });

    const history = await getDebtHistory(accountId);
    expect(
      history.map(row => ({ month: row.month, amount: row.amount })),
    ).toEqual([
      { month: 202401, amount: 9000 },
      { month: 202402, amount: 18000 },
      { month: 202403, amount: 12000 },
    ]);

    const account = await db.getAccount(accountId);
    expect(account?.tracked_debt).toBe(9000);
  });
});
