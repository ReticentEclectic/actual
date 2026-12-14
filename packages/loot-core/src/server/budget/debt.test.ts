import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as db from '#server/db';
import * as sheet from '#server/sheet';
import * as monthUtils from '#shared/months';

import { setBudget } from './actions';
import * as budget from './base';
import {
  clampTrackedDebt,
  computeDebtAttribution,
  debtHistoryId,
  getDebtHistory,
  maxTrackedDebtForBalance,
  settleDebtAccrual,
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

describe('computeDebtAttribution waterfill', () => {
  it('funds non-debt spend first, then accrues unfunded card spend', () => {
    const { byAccount, byCategory } = computeDebtAttribution(
      [
        {
          categoryId: 'groceries',
          budgeted: 10000,
          carryIn: 0,
          spendByAccount: {
            checking: -6000,
            card: -8000,
          },
        },
      ],
      ['card'],
    );

    expect(byAccount.get('card')).toBe(4000);
    expect(byCategory.get('groceries')).toBe(4000);
  });

  it('attributes the full card spend when non-debt already exhausted capacity', () => {
    const { byAccount, byCategory } = computeDebtAttribution(
      [
        {
          categoryId: 'groceries',
          budgeted: 10000,
          carryIn: 0,
          spendByAccount: {
            checking: -15000,
            card: -5000,
          },
        },
      ],
      ['card'],
    );

    expect(byAccount.get('card')).toBe(5000);
    expect(byCategory.get('groceries')).toBe(5000);
  });

  it('does not accrue when card spend fits in remaining capacity', () => {
    const { byAccount, byCategory } = computeDebtAttribution(
      [
        {
          categoryId: 'groceries',
          budgeted: 10000,
          carryIn: 0,
          spendByAccount: { card: -8000 },
        },
      ],
      ['card'],
    );

    expect(byAccount.get('card')).toBe(0);
    expect(byCategory.get('groceries')).toBe(0);
  });

  it('splits unfunded amounts across multiple debt-tracked accounts by id order', () => {
    const { byAccount } = computeDebtAttribution(
      [
        {
          categoryId: 'groceries',
          budgeted: 10000,
          carryIn: 0,
          spendByAccount: {
            cardA: -8000,
            cardB: -8000,
          },
        },
      ],
      ['cardB', 'cardA'],
    );

    // Sorted id order: cardA then cardB — cardA consumes remaining capacity.
    expect(byAccount.get('cardA')).toBe(0);
    expect(byAccount.get('cardB')).toBe(6000);
  });
});

describe('debt accrual engine', () => {
  beforeEach(global.emptyDatabase());
  afterEach(global.emptyDatabase());

  async function setupEnvelopeBudget() {
    await db.insertCategoryGroup({
      id: 'income-group',
      name: 'Income',
      is_income: 1,
    });
    await db.insertCategory({
      id: 'income',
      name: 'Income',
      cat_group: 'income-group',
      is_income: 1,
    });
    await db.insertCategoryGroup({
      id: 'expenses',
      name: 'Expenses',
      is_income: 0,
    });
    await db.insertCategory({
      id: 'groceries',
      name: 'Groceries',
      cat_group: 'expenses',
      is_income: 0,
    });

    await db.insertAccount({ id: 'checking', name: 'Checking' });
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 0,
    });

    await sheet.loadSpreadsheet(db);
    await budget.createBudget(['2024-01', '2024-02']);
  }

  it('accrues tracked_debt from unfunded card spend without changing categories', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });

    await db.insertTransaction({
      id: 't-check',
      date: '2024-01-05',
      account: 'checking',
      amount: -6000,
      category: 'groceries',
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-06',
      account: 'card',
      amount: -8000,
      category: 'groceries',
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    const account = await db.getAccount('card');
    expect(account?.tracked_debt).toBe(4000);

    const cardTxn = await db.first<{ category: string }>(
      `SELECT category FROM transactions WHERE id = ?`,
      ['t-card'],
    );
    expect(cardTxn?.category).toBe('groceries');
  });

  it('excludes debt-attributed overspend from last-month-overspent', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-06',
      account: 'card',
      amount: -15000,
      category: 'groceries',
    });

    // Force sum-amount / debt-excluded cells to refresh after direct inserts.
    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    const febSheet = monthUtils.sheetForMonth('2024-02');
    // leftover Jan = 10000 - 15000 = -5000; all of it is debt-attributed,
    // so February must not debit To Budget via last-month-overspent.
    expect(sheet.getCellValue(febSheet, 'last-month-overspent')).toBe(0);

    const account = await db.getAccount('card');
    expect(account?.tracked_debt).toBe(5000);
  });

  it('keeps non-debt overspend in last-month-overspent when mixed with card spend', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-check',
      date: '2024-01-05',
      account: 'checking',
      amount: -15000,
      category: 'groceries',
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-06',
      account: 'card',
      amount: -5000,
      category: 'groceries',
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    // leftover = -10000; debt-attributed = 5000; overspent to To Budget = -5000
    const febSheet = monthUtils.sheetForMonth('2024-02');
    expect(sheet.getCellValue(febSheet, 'last-month-overspent')).toBe(-5000);

    const account = await db.getAccount('card');
    expect(account?.tracked_debt).toBe(5000);
  });

  it('accrues tracked_debt the same way in tracking budget mode', async () => {
    await db.insertCategoryGroup({
      id: 'income-group',
      name: 'Income',
      is_income: 1,
    });
    await db.insertCategory({
      id: 'income',
      name: 'Income',
      cat_group: 'income-group',
      is_income: 1,
    });
    await db.insertCategoryGroup({
      id: 'expenses',
      name: 'Expenses',
      is_income: 0,
    });
    await db.insertCategory({
      id: 'groceries',
      name: 'Groceries',
      cat_group: 'expenses',
      is_income: 0,
    });
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 0,
    });

    db.runQuery(
      `INSERT INTO preferences (id, value) VALUES ('budgetType', 'tracking')`,
    );
    await sheet.loadSpreadsheet(db);
    sheet.get().meta().budgetType = 'tracking';
    await budget.createBudget(['2024-01', '2024-02']);

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-06',
      account: 'card',
      amount: -15000,
      category: 'groceries',
    });

    await settleDebtAccrual(['2024-01', '2024-02']);

    const account = await db.getAccount('card');
    expect(account?.tracked_debt).toBe(5000);

    // Tracking has no last-month-overspent / To Budget double-count path.
    expect(budget.getBudgetType()).toBe('tracking');
  });
});
