import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as db from '#server/db';
import * as sheet from '#server/sheet';
import * as monthUtils from '#shared/months';

import { setBudget, setCategoryCarryover } from './actions';
import * as budget from './base';
import {
  applyDebtBudgetRefundRelease,
  applyDebtFundedRefundRelease,
  clampTrackedDebt,
  computeDebtAttribution,
  debtBudgetId,
  debtHistoryId,
  disableDebtTracking,
  enableDebtTrackingFromCategory,
  enableDebtTrackingFromHistory,
  getDebtAccountMeta,
  getDebtBudget,
  getDebtFundedAmount,
  getDebtHistory,
  getExtraPaidThisCycle,
  getFirstTransactionMonth,
  getOpeningBalanceAmount,
  getPaymentAvailableBalances,
  getSuggestedPlannedAssign,
  laterCycleRefundAgainstPrior,
  maxTrackedDebtForBalance,
  releaseFundedFromLaterCycleRefund,
  seedDebtFromOpeningBalance,
  seedTrackedDebt,
  setDebtBudget,
  setDebtFundedAmount,
  setDebtMinimumPayment,
  setDebtPaydownPlan,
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
    const { byAccount, fundedByAccount, byCategory } = computeDebtAttribution(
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

    // Capacity left after checking: 4000 → card funded 4000, unfunded 4000.
    expect(fundedByAccount.get('card')).toBe(4000);
    expect(byAccount.get('card')).toBe(4000);
    expect(byCategory.get('groceries')).toBe(4000);
  });

  it('attributes the full card spend when non-debt already exhausted capacity', () => {
    const { byAccount, fundedByAccount, byCategory } = computeDebtAttribution(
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

    expect(fundedByAccount.get('card')).toBe(0);
    expect(byAccount.get('card')).toBe(5000);
    expect(byCategory.get('groceries')).toBe(5000);
  });

  it('does not accrue when card spend fits in remaining capacity', () => {
    const { byAccount, fundedByAccount, byCategory } = computeDebtAttribution(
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

    expect(fundedByAccount.get('card')).toBe(8000);
    expect(byAccount.get('card')).toBe(0);
    expect(byCategory.get('groceries')).toBe(0);
  });

  it('splits unfunded amounts across multiple debt-tracked accounts by id order', () => {
    const { byAccount, fundedByAccount } = computeDebtAttribution(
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
    expect(fundedByAccount.get('cardA')).toBe(8000);
    expect(byAccount.get('cardA')).toBe(0);
    expect(fundedByAccount.get('cardB')).toBe(2000);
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

  it('keeps Groceries spend in category reports when debt tracking is on', async () => {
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

    // Category report-style aggregation: group alive txns by category.
    const byCategory = await db.all<{
      category: string;
      total: number;
    }>(
      `SELECT category, SUM(amount) AS total
         FROM transactions
        WHERE tombstone = 0 AND category IS NOT NULL
        GROUP BY category`,
    );
    expect(byCategory).toEqual([
      expect.objectContaining({ category: 'groceries', total: -14000 }),
    ]);

    // Sheet spent cell still reflects full Groceries spend (checking + card).
    expect(
      sheet.getCellValue(
        monthUtils.sheetForMonth('2024-01'),
        'sum-amount-groceries',
      ),
    ).toBe(-14000);

    // Card payments Planned is parallel storage — never a categories row for reports.
    const debtCategory = await db.first(
      `SELECT id FROM categories WHERE id = ? OR name = ?`,
      ['card', 'Card payments'],
    );
    expect(debtCategory).toBeFalsy();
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

describe('seedTrackedDebt shared API', () => {
  beforeEach(global.emptyDatabase());

  it('replace mode sets tracked_debt, seed metadata, and history', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
    });
    await db.insertTransaction({
      id: 'bal',
      date: '2024-01-01',
      account: accountId,
      amount: -20000,
    });

    const first = await seedTrackedDebt({
      accountId,
      amount: 15000,
      asOfMonth: '2024-01',
      mode: 'replace',
      source: 'manual',
    });

    expect(first).toMatchObject({
      trackedDebt: 15000,
      debtSeedAmount: 15000,
      debtSeedMonth: 202401,
      source: 'manual',
    });

    const account = await db.getAccount(accountId);
    expect(account?.debt_tracking).toBe(1);
    expect(account?.tracked_debt).toBe(15000);
    expect(account?.debt_seed_amount).toBe(15000);
    expect(account?.debt_seed_month).toBe(202401);

    // Idempotent: same replace args leave the same state.
    const second = await seedTrackedDebt({
      accountId,
      amount: 15000,
      asOfMonth: '2024-01',
      mode: 'replace',
      source: 'manual',
    });
    expect(second.trackedDebt).toBe(15000);
    expect((await db.getAccount(accountId))?.tracked_debt).toBe(15000);
  });

  it('add mode increments tracked_debt and clamps to owed balance', async () => {
    const accountId = await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 5000,
      debt_seed_amount: 5000,
      debt_seed_month: 202401,
    });
    await db.insertTransaction({
      id: 'bal',
      date: '2024-01-01',
      account: accountId,
      amount: -12000,
    });

    const result = await seedTrackedDebt({
      accountId,
      amount: 10000,
      asOfMonth: '2024-02',
      mode: 'add',
      source: 'opening-balance',
    });

    // 5000 + 10000 = 15000 proposed, clamped to owed 12000.
    expect(result.trackedDebt).toBe(12000);
    expect(result.debtSeedAmount).toBe(15000);
    expect((await db.getAccount(accountId))?.tracked_debt).toBe(12000);
  });
});

describe('toggle-on Case A / B / opening-balance', () => {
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
    await db.insertCategory({
      id: 'card-debt',
      name: 'Card Payment',
      cat_group: 'expenses',
      is_income: 0,
    });

    await db.insertAccount({ id: 'checking', name: 'Checking' });
    await db.insertAccount({ id: 'card', name: 'Card' });
    await db.insertPayee({ name: '', transfer_acct: 'checking' });
    await db.insertPayee({ name: '', transfer_acct: 'card' });

    await sheet.loadSpreadsheet(db);
    await budget.createBudget(['2024-01', '2024-02']);
  }

  it('Case A replays unfunded spend and treats inbound transfers as payments', async () => {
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

    // Ordinary inbound transfer (not yet flagged) should count as a payment.
    const transferCard = await db.first<db.DbPayee>(
      `SELECT * FROM payees WHERE transfer_acct = 'card'`,
    );
    const paymentId = await db.insertTransaction({
      id: 't-pay',
      date: '2024-01-20',
      account: 'checking',
      amount: -3000,
      payee: transferCard!.id,
    });
    await db.insertTransaction({
      id: 't-pay-opp',
      date: '2024-01-20',
      account: 'card',
      amount: 3000,
      payee: (await db.first<db.DbPayee>(
        `SELECT * FROM payees WHERE transfer_acct = 'checking'`,
      ))!.id,
      transfer_id: paymentId,
    });
    await db.updateTransaction({
      id: paymentId,
      transfer_id: 't-pay-opp',
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);

    const result = await enableDebtTrackingFromHistory({ accountId: 'card' });

    // Accrual 5000 − payment 3000 = 2000
    expect(result.trackedDebt).toBe(2000);
    expect(result.seedMonth).toBe('2024-01');
    expect(result.unexplainedBalance).toBe(0);

    const account = await db.getAccount('card');
    expect(account?.debt_tracking).toBe(1);
    expect(account?.debt_seed_amount).toBe(0);
    expect(account?.debt_seed_month).toBe(202401);

    const inbound = await db.first<{ is_debt_payment: number }>(
      `SELECT is_debt_payment FROM transactions WHERE id = ?`,
      ['t-pay-opp'],
    );
    expect(inbound?.is_debt_payment).toBe(1);

    const history = await getDebtHistory('card', '2024-01');
    expect(history[0]?.amount).toBe(2000);
  });

  it('Case B seeds from a negative category leftover without rewriting categories', async () => {
    await setupEnvelopeBudget();

    // Manual debt-category workaround: budget 0, "debt" spend −8000 → leftover −8000.
    await setBudget({
      category: 'card-debt',
      month: '2024-01',
      amount: 0,
    });
    await db.insertTransaction({
      id: 'debt-cat',
      date: '2024-01-05',
      account: 'card',
      amount: -8000,
      category: 'card-debt',
    });
    // Extra balance headroom so clamp does not shrink the seed.
    await db.insertTransaction({
      id: 'bal',
      date: '2024-01-01',
      account: 'card',
      amount: -2000,
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-card-debt`);
    await sheet.waitOnSpreadsheet();

    const result = await enableDebtTrackingFromCategory({
      accountId: 'card',
      categoryId: 'card-debt',
      month: '2024-01',
    });

    expect(result.categoryLeftover).toBe(-8000);
    expect(result.seedAmount).toBe(8000);
    expect(result.trackedDebt).toBe(8000);

    const account = await db.getAccount('card');
    expect(account?.debt_tracking).toBe(1);
    expect(account?.tracked_debt).toBe(8000);
    expect(account?.debt_seed_amount).toBe(8000);
    expect(account?.debt_seed_month).toBe(202401);

    // Category is unchanged (Case B never rewrites history).
    const txn = await db.first<{ category: string }>(
      `SELECT category FROM transactions WHERE id = ?`,
      ['debt-cat'],
    );
    expect(txn?.category).toBe('card-debt');

    // Settle must not wipe the Case B seed baseline.
    await settleDebtAccrual(['2024-01', '2024-02']);
    expect((await db.getAccount('card'))?.tracked_debt).toBe(8000);
  });

  it('opening-balance seed defaults to the full owed balance', async () => {
    await db.insertAccount({ id: 'card', name: 'Card' });
    await db.insertTransaction({
      id: 'start',
      date: '2024-01-01',
      account: 'card',
      amount: -25000,
      starting_balance_flag: true,
    });

    expect(getOpeningBalanceAmount('card')).toBe(-25000);
    expect(getFirstTransactionMonth('card')).toBe('2024-01');

    const result = await seedDebtFromOpeningBalance({ accountId: 'card' });
    expect(result.trackedDebt).toBe(25000);
    expect(result.source).toBe('opening-balance');
    expect(result.debtSeedAmount).toBe(25000);

    const account = await db.getAccount('card');
    expect(account?.debt_tracking).toBe(1);
    expect(account?.tracked_debt).toBe(25000);
  });

  it('Case A reports unexplained opening-balance debt for a follow-up seed', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      id: 'start',
      date: '2024-01-01',
      account: 'card',
      amount: -20000,
      starting_balance_flag: true,
    });

    const result = await enableDebtTrackingFromHistory({ accountId: 'card' });
    expect(result.trackedDebt).toBe(0);
    expect(result.openingBalanceAmount).toBe(-20000);
    expect(result.unexplainedBalance).toBe(20000);

    const seeded = await seedDebtFromOpeningBalance({
      accountId: 'card',
      amount: result.unexplainedBalance,
      asOfMonth: result.seedMonth ?? '2024-01',
    });
    expect(seeded.trackedDebt).toBe(20000);
  });
});

describe('debt_budgets / Card payments sheet cells', () => {
  beforeEach(global.emptyDatabase());
  afterEach(global.emptyDatabase());

  it('setDebtBudget upserts by {YYYYMM}-{accountId} id', async () => {
    await db.insertAccount({ id: 'card', name: 'Card', debt_tracking: 1 });

    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 5000,
    });
    expect(debtBudgetId('2024-01', 'card')).toBe('202401-card');
    expect(getDebtBudget({ account: 'card', month: '2024-01' })).toBe(5000);

    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 7500,
    });
    expect(getDebtBudget({ account: 'card', month: '2024-01' })).toBe(7500);

    const rows = await db.all<{ id: string; amount: number }>(
      'SELECT id, amount FROM debt_budgets WHERE account = ?',
      ['card'],
    );
    expect(rows).toEqual([{ id: '202401-card', amount: 7500 }]);
  });

  it('includes debt budgets in envelope total-budgeted / to-budget', async () => {
    await db.insertAccount({ id: 'checking', name: 'Checking' });
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 5000,
    });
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

    await sheet.loadSpreadsheet(db);
    await budget.createBudget(['2024-01']);

    await db.insertTransaction({
      date: '2024-01-15',
      amount: 10000,
      account: 'checking',
      category: 'income',
    });
    await setBudget({ category: 'groceries', month: '2024-01', amount: 1000 });
    await sheet.waitOnSpreadsheet();

    const janSheet = monthUtils.sheetForMonth('2024-01');
    // Income 10000, groceries budgeted 1000 → to-budget 9000
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(9000);

    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 2500,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(janSheet, 'debt-budget-card')).toBe(2500);
    expect(sheet.getCellValue(janSheet, 'debt-group-budget')).toBe(2500);
    // Debt payment intent also consumes Available
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(6500);
  });

  it('does not create real category rows for Card payments', async () => {
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 5000,
    });
    await setDebtBudget({
      account: 'card',
      month: '2024-03',
      amount: 2500,
    });

    const fakeCategory = await db.first(
      `SELECT id FROM categories WHERE id = ? OR name = ?`,
      ['card', 'Card payments'],
    );
    expect(fakeCategory).toBeFalsy();

    const budgetJoin = await db.first(
      `SELECT b.id FROM zero_budgets b
         JOIN categories c ON c.id = b.category
        WHERE b.category = ?`,
      ['card'],
    );
    expect(budgetJoin).toBeFalsy();
  });
});

describe('debt account meta / extra paid / disable', () => {
  beforeEach(global.emptyDatabase());
  afterEach(global.emptyDatabase());

  it('setDebtMinimumPayment upserts debt_account_meta', async () => {
    await db.insertAccount({ id: 'card', name: 'Card', debt_tracking: 1 });

    const first = await setDebtMinimumPayment({
      accountId: 'card',
      minimumPayment: 3500,
      month: '2024-02',
    });
    expect(first.minimum_payment).toBe(3500);
    expect(first.minimum_payment_month).toBe(202402);

    const second = await setDebtMinimumPayment({
      accountId: 'card',
      minimumPayment: 4000,
      month: '2024-03',
    });
    expect(second.minimum_payment).toBe(4000);
    expect(second.minimum_payment_month).toBe(202403);

    const meta = await getDebtAccountMeta('card');
    expect(meta?.minimum_payment).toBe(4000);

    await setDebtMinimumPayment({
      accountId: 'card',
      minimumPayment: null,
    });
    expect((await getDebtAccountMeta('card'))?.minimum_payment).toBeNull();
  });

  it('setDebtPaydownPlan upserts plan targets on debt_account_meta', async () => {
    await db.insertAccount({ id: 'card', name: 'Card', debt_tracking: 1 });

    const first = await setDebtPaydownPlan({
      accountId: 'card',
      monthlyExtra: 5000,
      targetMonth: '2025-06',
    });
    expect(first.plan_monthly_extra).toBe(5000);
    expect(first.plan_target_month).toBe(202506);

    const second = await setDebtPaydownPlan({
      accountId: 'card',
      monthlyExtra: null,
      targetMonth: '2026-01',
    });
    expect(second.plan_monthly_extra).toBeNull();
    expect(second.plan_target_month).toBe(202601);

    await setDebtPaydownPlan({
      accountId: 'card',
      monthlyExtra: null,
      targetMonth: null,
    });
    const cleared = await getDebtAccountMeta('card');
    expect(cleared?.plan_monthly_extra).toBeNull();
    expect(cleared?.plan_target_month).toBeNull();
  });

  it('getExtraPaidThisCycle is payments beyond debt budget', async () => {
    await db.insertAccount({ id: 'checking', name: 'Checking' });
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 10000,
    });
    await db.insertPayee({
      id: 'transfer-card',
      name: '',
      transfer_acct: 'card',
    });

    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 5000,
    });

    expect(getExtraPaidThisCycle('card', '2024-01')).toBe(0);

    await db.insertTransaction({
      id: 'pay1',
      date: '2024-01-10',
      amount: 7500,
      account: 'card',
      payee: 'transfer-card',
      is_debt_payment: 1,
    });

    expect(getExtraPaidThisCycle('card', '2024-01')).toBe(2500);
  });

  it('disableDebtTracking clears the flag', async () => {
    await db.insertAccount({
      id: 'card',
      name: 'Card',
      debt_tracking: 1,
      tracked_debt: 5000,
    });
    await upsertDebtHistory({
      accountId: 'card',
      month: '2024-01',
      amount: 5000,
    });

    await disableDebtTracking({ accountId: 'card' });

    const account = await db.getAccount('card');
    expect(account?.debt_tracking).toBe(0);
    // History retained for audit
    expect(await getDebtHistory('card')).toHaveLength(1);
  });
});

describe('laterCycleRefundAgainstPrior', () => {
  it('caps refund credit to the prior baseline', () => {
    expect(laterCycleRefundAgainstPrior(5000, 3000)).toBe(3000);
    expect(laterCycleRefundAgainstPrior(5000, 8000)).toBe(5000);
    expect(laterCycleRefundAgainstPrior(0, 3000)).toBe(0);
  });
});

describe('refund settlement', () => {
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

  it('same-cycle refund reverses accrual via net spend', async () => {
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
    await db.insertTransaction({
      id: 't-refund',
      date: '2024-01-20',
      account: 'card',
      amount: 5000,
      category: 'groceries',
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    // Net card spend -10000 against 10000 budget → no unfunded debt.
    const account = await db.getAccount('card');
    expect(account?.tracked_debt).toBe(0);
    // Funded stays at the funded slice of net spend (10000).
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );
  });

  it('same-cycle refund shrinks Funded payment Available', async () => {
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
      amount: -8000,
      category: 'groceries',
    });

    const janSheet = monthUtils.sheetForMonth('2024-01');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      8000,
    );
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      8000,
    );

    await db.insertTransaction({
      id: 't-refund',
      date: '2024-01-18',
      account: 'card',
      amount: 3000,
      category: 'groceries',
    });
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(0);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      5000,
    );
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      5000,
    );
  });

  it('later-cycle refund drops unfunded debt and releases Planned to To Budget', async () => {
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

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );

    await setDebtBudget({
      account: 'card',
      month: '2024-02',
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();

    const febSheet = monthUtils.sheetForMonth('2024-02');
    const toBudgetBefore = numberOrZero(
      sheet.getCellValue(febSheet, 'to-budget'),
    );

    await db.insertTransaction({
      id: 't-refund',
      date: '2024-02-10',
      account: 'card',
      amount: 3000,
      category: 'groceries',
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-02')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(2000);
    expect(getDebtBudget({ account: 'card', month: '2024-02' })).toBe(2000);
    // Refund only covered unfunded — Jan Funded unchanged.
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );

    const releaseRow = await db.first<{ refund_release: number }>(
      `SELECT refund_release FROM debt_budgets WHERE id = ?`,
      ['202402-card'],
    );
    expect(releaseRow?.refund_release).toBe(3000);

    // Released Planned dollars return to To Budget.
    expect(sheet.getCellValue(febSheet, 'debt-budget-card')).toBe(2000);
    expect(numberOrZero(sheet.getCellValue(febSheet, 'to-budget'))).toBe(
      toBudgetBefore + 3000,
    );

    // Idempotent: settling again does not double-release.
    await settleDebtAccrual(['2024-01', '2024-02']);
    expect(getDebtBudget({ account: 'card', month: '2024-02' })).toBe(2000);
    expect((await db.getAccount('card'))?.tracked_debt).toBe(2000);
  });

  it('later-cycle refund excess frees prior Funded without To Budget credit', async () => {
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
      amount: -8000,
      category: 'groceries',
    });

    const janSheet = monthUtils.sheetForMonth('2024-01');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(0);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      8000,
    );

    const febSheet = monthUtils.sheetForMonth('2024-02');
    const toBudgetBefore = numberOrZero(
      sheet.getCellValue(febSheet, 'to-budget'),
    );

    await db.insertTransaction({
      id: 't-refund',
      date: '2024-02-10',
      account: 'card',
      amount: 5000,
      category: 'groceries',
    });
    sheet.get().recompute(`${febSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(0);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      3000,
    );
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      3000,
    );
    // Funded was never in total-budgeted — no second To Budget credit.
    expect(numberOrZero(sheet.getCellValue(febSheet, 'to-budget'))).toBe(
      toBudgetBefore,
    );

    await settleDebtAccrual(['2024-01', '2024-02']);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      3000,
    );
  });

  it('later-cycle refund covering unfunded then excess frees Funded', async () => {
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

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );

    await db.insertTransaction({
      id: 't-refund',
      date: '2024-02-10',
      account: 'card',
      amount: 8000,
      category: 'groceries',
    });
    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-02')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    // 5000 against unfunded, 3000 excess against Jan Funded.
    expect((await db.getAccount('card'))?.tracked_debt).toBe(0);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      7000,
    );
  });

  it('applyDebtBudgetRefundRelease caps to budgeted amount and restores on zero', async () => {
    await db.insertAccount({ id: 'card', name: 'Card', debt_tracking: 1 });
    await setDebtBudget({
      account: 'card',
      month: '2024-03',
      amount: 4000,
    });

    expect(
      await applyDebtBudgetRefundRelease({
        accountId: 'card',
        month: '2024-03',
        refundApplied: 5000,
      }),
    ).toEqual({ released: 4000, amount: 0 });
    expect(getDebtBudget({ account: 'card', month: '2024-03' })).toBe(0);

    expect(
      await applyDebtBudgetRefundRelease({
        accountId: 'card',
        month: '2024-03',
        refundApplied: 0,
      }),
    ).toEqual({ released: 0, amount: 4000 });
    expect(getDebtBudget({ account: 'card', month: '2024-03' })).toBe(4000);
  });

  it('applyDebtFundedRefundRelease only frees leftover Funded after payments', async () => {
    await db.insertAccount({ id: 'card', name: 'Card', debt_tracking: 1 });
    await setDebtFundedAmount({
      account: 'card',
      month: '2024-03',
      fundedAmount: 6000,
    });
    await db.insertPayee({
      id: 'transfer-card',
      name: '',
      transfer_acct: 'card',
    });
    await db.insertTransaction({
      id: 'pay1',
      date: '2024-03-15',
      amount: 2000,
      account: 'card',
      payee: 'transfer-card',
      is_debt_payment: 1,
    });

    expect(
      await applyDebtFundedRefundRelease({
        accountId: 'card',
        month: '2024-03',
        refundExcess: 5000,
      }),
    ).toEqual({ released: 4000, fundedAmount: 2000 });

    expect(
      await releaseFundedFromLaterCycleRefund({
        accountId: 'card',
        priorMonths: ['2024-03'],
        refundExcess: 1000,
      }),
    ).toBe(0);
  });
});

describe('payment Available Funded / Planned ledger', () => {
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
    await db.insertCategory({
      id: 'dining',
      name: 'Dining',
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

  it('funded-only card spend fills Funded and leaves To Budget unchanged', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      date: '2024-01-02',
      amount: 20000,
      account: 'checking',
      category: 'income',
    });
    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await sheet.waitOnSpreadsheet();

    const janSheet = monthUtils.sheetForMonth('2024-01');
    const toBudgetBefore = sheet.getCellValue(janSheet, 'to-budget');
    expect(toBudgetBefore).toBe(10000);

    await db.insertTransaction({
      id: 't-card-funded',
      date: '2024-01-10',
      account: 'card',
      amount: -8000,
      category: 'groceries',
    });
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      8000,
    );
    expect(getDebtBudget({ account: 'card', month: '2024-01' })).toBe(0);
    expect(sheet.getCellValue(janSheet, 'debt-funded-card')).toBe(8000);
    // Planned leftover excludes Funded (no double-count with Planned UI).
    expect(sheet.getCellValue(janSheet, 'debt-leftover-card')).toBe(0);
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      8000,
    );
    // Funded auto-move must not claim To Budget (unlike Planned / Card payments).
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(toBudgetBefore);
    expect((await db.getAccount('card'))?.tracked_debt).toBe(0);
  });

  it('mixed funded/unfunded splits Funded vs tracked_debt without To Budget change', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      date: '2024-01-02',
      amount: 20000,
      account: 'checking',
      category: 'income',
    });
    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await sheet.waitOnSpreadsheet();

    const janSheet = monthUtils.sheetForMonth('2024-01');
    const toBudgetBefore = sheet.getCellValue(janSheet, 'to-budget');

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
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      4000,
    );
    expect((await db.getAccount('card'))?.tracked_debt).toBe(4000);
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(toBudgetBefore);
  });

  it('sums Funded across multiple categories on the same card', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 5000,
    });
    await setBudget({
      category: 'dining',
      month: '2024-01',
      amount: 3000,
    });

    await db.insertTransaction({
      id: 't-groc',
      date: '2024-01-08',
      account: 'card',
      amount: -4000,
      category: 'groceries',
    });
    await db.insertTransaction({
      id: 't-dine',
      date: '2024-01-09',
      account: 'card',
      amount: -2500,
      category: 'dining',
    });

    const janSheet = monthUtils.sheetForMonth('2024-01');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    sheet.get().recompute(`${janSheet}!sum-amount-dining`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      6500,
    );
    expect(sheet.getCellValue(janSheet, 'debt-leftover-card')).toBe(0);
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      6500,
    );
  });

  it('debt payment spends payment Available preferring Funded first', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-08',
      account: 'card',
      amount: -7000,
      category: 'groceries',
    });
    // Budget-screen Planned assign (Card payments UI).
    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 5000,
    });

    const janSheet = monthUtils.sheetForMonth('2024-01');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      7000,
    );

    await db.insertPayee({
      id: 'transfer-card',
      name: '',
      transfer_acct: 'card',
    });
    // Pay 9000: draws Funded 7000 then Planned 2000 → leftovers 0 / 3000.
    await db.insertTransaction({
      id: 'pay1',
      date: '2024-01-20',
      amount: 9000,
      account: 'card',
      payee: 'transfer-card',
      is_debt_payment: 1,
    });
    sheet.get().recompute(`${janSheet}!debt-sum-amount-card`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    const balances = getPaymentAvailableBalances({
      account: 'card',
      month: '2024-01',
    });
    expect(balances).toMatchObject({
      funded: 7000,
      planned: 5000,
      payments: 9000,
      available: 3000,
      fundedRemaining: 0,
      plannedRemaining: 3000,
    });
    // Planned leftover after Funded-first draw; payment Available = full ledger.
    expect(sheet.getCellValue(janSheet, 'debt-leftover-card')).toBe(3000);
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      3000,
    );
  });

  it('Planned assign still consumes To Budget; Funded does not double-count', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      date: '2024-01-02',
      amount: 20000,
      account: 'checking',
      category: 'income',
    });
    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await sheet.waitOnSpreadsheet();

    const janSheet = monthUtils.sheetForMonth('2024-01');
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(10000);

    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-08',
      account: 'card',
      amount: -6000,
      category: 'groceries',
    });
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(10000);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      6000,
    );

    await setDebtBudget({
      account: 'card',
      month: '2024-01',
      amount: 2500,
    });
    await sheet.waitOnSpreadsheet();

    // Only Planned hits total-budgeted; Funded stays out of the claim.
    expect(sheet.getCellValue(janSheet, 'debt-budget-card')).toBe(2500);
    expect(sheet.getCellValue(janSheet, 'debt-funded-card')).toBe(6000);
    expect(sheet.getCellValue(janSheet, 'debt-group-budget')).toBe(2500);
    expect(sheet.getCellValue(janSheet, 'to-budget')).toBe(7500);
    // Planned leftover is Planned-only; payment Available includes Funded.
    expect(sheet.getCellValue(janSheet, 'debt-leftover-card')).toBe(2500);
    expect(sheet.getCellValue(janSheet, 'debt-payment-available-card')).toBe(
      8500,
    );
  });

  it('suggested Planned assign is unfunded debt, not Funded spend', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-08',
      account: 'card',
      amount: -15000,
      category: 'groceries',
    });
    const janSheet = monthUtils.sheetForMonth('2024-01');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01']);
    await sheet.waitOnSpreadsheet();

    // Funded 10000 + unfunded 5000.
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );
    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);
    expect(getSuggestedPlannedAssign('card')).toBe(5000);
  });

  it('Tweak B: unfunded overspend stays out of last-month-overspent with Funded path live', async () => {
    await setupEnvelopeBudget();

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });
    await db.insertTransaction({
      id: 't-card',
      date: '2024-01-08',
      account: 'card',
      amount: -15000,
      category: 'groceries',
    });
    const janSheet = monthUtils.sheetForMonth('2024-01');
    const febSheet = monthUtils.sheetForMonth('2024-02');
    sheet.get().recompute(`${janSheet}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);
    expect(getDebtFundedAmount({ account: 'card', month: '2024-01' })).toBe(
      10000,
    );
    // Debt-attributed overspend must not debit next To Budget (Tweak B).
    expect(sheet.getCellValue(febSheet, 'last-month-overspent')).toBe(0);
  });
});

describe('carryover Tweak A coexistence', () => {
  beforeEach(global.emptyDatabase());
  afterEach(global.emptyDatabase());

  async function setupMixedOverspendBudget() {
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

    await setBudget({
      category: 'groceries',
      month: '2024-01',
      amount: 10000,
    });

    // Checking overspend 50 + card overspend 50 (debt-attributed unfunded).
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
  }

  it('Rollover on: carries full leftover including unfunded card overspend', async () => {
    await setupMixedOverspendBudget();
    await setCategoryCarryover({
      category: 'groceries',
      startMonth: '2024-01',
      flag: true,
    });

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);

    const janSheet = monthUtils.sheetForMonth('2024-01');
    const febSheet = monthUtils.sheetForMonth('2024-02');
    // Jan leftover = 10000 - 20000 = -10000
    expect(sheet.getCellValue(janSheet, 'leftover-groceries')).toBe(-10000);
    // Tweak A: Feb carry-in keeps the full −10000 (including debt slice).
    expect(sheet.getCellValue(febSheet, 'leftover-groceries')).toBe(-10000);
    // Carryover on ⇒ last-month-overspent skips the category.
    expect(sheet.getCellValue(febSheet, 'last-month-overspent')).toBe(0);
  });

  it('Rollover off: negatives do not carry; unfunded debt still skips To Budget', async () => {
    await setupMixedOverspendBudget();
    // Carryover left off (default).

    sheet
      .get()
      .recompute(`${monthUtils.sheetForMonth('2024-01')}!sum-amount-groceries`);
    await settleDebtAccrual(['2024-01', '2024-02']);
    await sheet.waitOnSpreadsheet();

    expect((await db.getAccount('card'))?.tracked_debt).toBe(5000);

    const janSheet = monthUtils.sheetForMonth('2024-01');
    const febSheet = monthUtils.sheetForMonth('2024-02');
    expect(sheet.getCellValue(janSheet, 'leftover-groceries')).toBe(-10000);
    // No rollover ⇒ Feb category leftover starts at 0 (no Feb activity).
    expect(sheet.getCellValue(febSheet, 'leftover-groceries')).toBe(0);
    // Tweak B: only non-debt overspend (−5000 checking) hits next To Budget.
    expect(sheet.getCellValue(febSheet, 'last-month-overspent')).toBe(-5000);
  });
});

function numberOrZero(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}
