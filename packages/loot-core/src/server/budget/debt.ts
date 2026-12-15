/**
 * Clamp helpers, monthly `debt_history` snapshotting, accrual,
 * toggle-on seeding, payment Available (`debt_budgets`) sheet cells,
 * refund settlement, and category carry-in for the first-class
 * `tracked_debt` / unfunded-debt primitive.
 *
 * Invariant: tracked debt is never negative and never exceeds the
 * account's owed balance (`max(0, -balance)`). Writers must apply this
 * clamp on every update so synced clients stay consistent.
 *
 * History: on any `tracked_debt` mutation, upsert a synced
 * `debt_history` row for that month (id = `{YYYYMM}-{accountId}`).
 *
 * Accrual / Tweak B (unfunded debt): unfunded expense spend on
 * debt-tracked on-budget accounts increases `tracked_debt` (UX:
 * **Unfunded debt**) without changing transaction categories.
 * Non-debt-account spend consumes category capacity first (waterfill);
 * the remainder attributable to debt-tracked accounts accrues. That
 * portion is excluded from envelope `last-month-overspent` so next-month
 * To Budget is not double-hit.
 *
 * Carry-in / Tweak A (optional Rollover): when category Rollover is on,
 * the full leftover (including overspend) carries into the next month
 * on that category — debt tracking does **not** strip the unfunded
 * slice from carry-in. When Rollover is off, negatives do not carry;
 * the unfunded slice still becomes card unfunded debt and still does
 * not debit next-month To Budget (Tweak B).
 *
 * Payment Available (account ledger, not a budget category):
 * - **Funded** (`funded_amount`): funded category spend on a debt-tracked
 *   card auto-moves that many cents into payment Available. To Budget
 *   stays net-neutral — Funded is NOT part of `debt-group-budget` /
 *   `total-budgeted`.
 * - **Planned** (`amount`): budget-screen assigns from To Budget (extra
 *   principal / paydown via Card payments). Planned DOES roll into
 *   `total-budgeted`. Account view does not budget these.
 * Paying the card spends payment Available preferring Funded first;
 * leftover = Planned + Funded − debt payments.
 *
 * Refunds: same-cycle refunds net into monthly spend so accrual and
 * Funded reverse cleanly. Later-cycle refunds (1) reduce unfunded debt,
 * (2) release Planned back to To Budget (envelope) / unassign (tracking),
 * and (3) free leftover prior-month Funded without a second To Budget
 * credit (categorized refund already restored category capacity).
 *
 * Seeding: shared `debt/seed` API used by toggle-on Case A/B, opening-
 * balance, manual override, and (later) YNAB import. When
 * `debt_seed_month` is set, settle starts from that month with
 * `debt_seed_amount` as the baseline so Case B seeds are not wiped.
 */

import * as db from '#server/db';
import * as sheet from '#server/sheet';
import { resolveName } from '#server/spreadsheet/util';
import { batchMessages } from '#server/sync';
import * as monthUtils from '#shared/months';
import { safeNumber } from '#shared/util';
import type { AccountEntity } from '#types/models';
import type { DebtSeedMode, DebtSeedSource } from '#types/models/debt';

import { number, sumAmounts } from './util';

function getBudgetTypeFromSheet(): string {
  return sheet.get().meta().budgetType || 'envelope';
}

/**
 * Maximum tracked debt allowed for an account balance (integer cents).
 * Positive / zero balances allow no tracked debt.
 */
export function maxTrackedDebtForBalance(balance: number): number {
  return Math.max(0, -balance);
}

/**
 * Clamp a proposed tracked-debt value to `[0, max(0, -balance)]`.
 */
export function clampTrackedDebt(proposed: number, balance: number): number {
  const max = maxTrackedDebtForBalance(balance);
  return Math.max(0, Math.min(proposed, max));
}

/** Convert a `YYYY-MM` month string to the integer DB form (`YYYYMM`). */
export function toDbMonth(month: string): number {
  return parseInt(month.replace('-', ''), 10);
}

/**
 * Stable primary key for a monthly debt history snapshot.
 * Matches budget row ids: `{YYYYMM}-{accountId}`.
 */
export function debtHistoryId(
  month: string | number,
  accountId: AccountEntity['id'],
): string {
  const dbMonth = typeof month === 'number' ? month : toDbMonth(month);
  return `${dbMonth}-${accountId}`;
}

/**
 * Stable primary key for a monthly payment Available (`debt_budgets`) row.
 * Same shape as history / category budgets: `{YYYYMM}-{accountId}`.
 */
export function debtBudgetId(
  month: string | number,
  accountId: AccountEntity['id'],
): string {
  return debtHistoryId(month, accountId);
}

/**
 * Read Planned payment Available for an account/month (cents).
 * Budget Card payments UI reads this as the Planned assign.
 */
export function getDebtBudget({
  account,
  month,
}: {
  account: AccountEntity['id'];
  month: string;
}): number {
  const row = db.firstSync<Pick<db.DbDebtBudget, 'amount'>>(
    `SELECT amount FROM debt_budgets WHERE month = ? AND account = ?`,
    [toDbMonth(month), account],
  );
  return row?.amount || 0;
}

/**
 * Read Funded payment Available for an account/month (cents).
 * Auto-written by settle from funded debt-tracked spend.
 */
export function getDebtFundedAmount({
  account,
  month,
}: {
  account: AccountEntity['id'];
  month: string;
}): number {
  const row = db.firstSync<Pick<db.DbDebtBudget, 'funded_amount'>>(
    `SELECT funded_amount FROM debt_budgets WHERE month = ? AND account = ?`,
    [toDbMonth(month), account],
  );
  return row?.funded_amount || 0;
}

export type PaymentAvailableBalances = {
  /** Gross Funded for the month (before payments). */
  funded: number;
  /** Gross Planned for the month (before payments). */
  planned: number;
  /** Debt payments posted this month (positive cents). */
  payments: number;
  /** Payment Available leftover: funded + planned − payments. */
  available: number;
  /** Remaining Funded after payments (Funded drawn first). */
  fundedRemaining: number;
  /** Remaining Planned after payments (after Funded is exhausted). */
  plannedRemaining: number;
};

/**
 * Payment Available ledger balances for an account/month.
 * Payments spend Funded first, then Planned.
 */
export function getPaymentAvailableBalances({
  account,
  month,
}: {
  account: AccountEntity['id'];
  month: string;
}): PaymentAvailableBalances {
  const funded = getDebtFundedAmount({ account, month });
  const planned = getDebtBudget({ account, month });
  const payments = getDebtPaymentsForMonth(account, month);
  const available = funded + planned - payments;
  const fundedRemaining = Math.max(0, funded - payments);
  const paymentsAfterFunded = Math.max(0, payments - funded);
  const plannedRemaining = Math.max(0, planned - paymentsAfterFunded);
  return {
    funded,
    planned,
    payments,
    available,
    fundedRemaining,
    plannedRemaining,
  };
}

/**
 * Suggested Planned assign for the budget screen: current **Unfunded
 * debt** (`tracked_debt`). Funded payment Available already covers
 * funded card spend — do not re-assign that slice via Planned.
 */
export function getSuggestedPlannedAssign(
  accountId: AccountEntity['id'],
): number {
  const account = db.firstSync<Pick<db.DbAccount, 'tracked_debt'>>(
    `SELECT tracked_debt FROM accounts WHERE id = ?`,
    [accountId],
  );
  return Math.max(0, account?.tracked_debt ?? 0);
}

/**
 * Upsert Planned payment Available for an account/month (To Budget–
 * consuming). **Budget-screen assignment** — not account-view budgeting.
 * Writes sync via normal LWW cell messages; the sheet mirrors via
 * `handleDebtBudgetChange`. Card payments / paydown-plan assigns call this.
 *
 * Planned is for **unfunded** paydown and extra principal. Funded spend
 * already sits in `funded_amount` and must not also be assigned here
 * (see {@link getSuggestedPlannedAssign}). Amounts above unfunded debt
 * are allowed (extra principal) but are not needed to cover Funded.
 */
export function setDebtBudget({
  account,
  month,
  amount,
}: {
  account: AccountEntity['id'];
  month: string;
  amount: unknown;
}): Promise<void> {
  const safeAmount = safeNumber(typeof amount === 'number' ? amount : 0);
  const dbMonth = toDbMonth(month);
  const id = debtBudgetId(dbMonth, account);

  const existing = db.firstSync<Pick<db.DbDebtBudget, 'id'>>(
    `SELECT id FROM debt_budgets WHERE id = ?`,
    [id],
  );
  if (existing) {
    // User / plan edits set Planned; leave refund_release and funded_amount
    // so settle only applies deltas when refunds / funded spend change.
    return db.update('debt_budgets', { id, amount: safeAmount });
  }
  return db.insert('debt_budgets', {
    id,
    month: dbMonth,
    account,
    amount: safeAmount,
    funded_amount: 0,
    refund_release: 0,
  });
}

/**
 * Upsert Funded payment Available for an account/month. Called by settle
 * from waterfill-funded debt-tracked spend. Does not touch Planned
 * (`amount`) so Planned assigns are not double-counted into To Budget.
 */
export async function setDebtFundedAmount({
  account,
  month,
  fundedAmount,
}: {
  account: AccountEntity['id'];
  month: string;
  fundedAmount: number;
}): Promise<void> {
  const safeFunded = safeNumber(Math.max(0, Math.round(fundedAmount)));
  const dbMonth = toDbMonth(month);
  const id = debtBudgetId(dbMonth, account);

  const existing = db.firstSync<
    Pick<db.DbDebtBudget, 'id' | 'amount' | 'refund_release'>
  >(`SELECT id, amount, refund_release FROM debt_budgets WHERE id = ?`, [id]);

  if (existing) {
    await db.update('debt_budgets', { id, funded_amount: safeFunded });
  } else {
    await db.insert('debt_budgets', {
      id,
      month: dbMonth,
      account,
      amount: 0,
      funded_amount: safeFunded,
      refund_release: 0,
    });
  }

  const spreadsheet = sheet.get();
  if (spreadsheet) {
    const sheetName = monthUtils.sheetForMonth(month);
    const cell = resolveName(sheetName, `debt-funded-${account}`);
    if (spreadsheet.hasCell(cell)) {
      spreadsheet.set(cell, safeFunded);
    }
  }
}

/**
 * Read per-account debt metadata (minimum payment, etc.).
 */
export async function getDebtAccountMeta(
  accountId: AccountEntity['id'],
): Promise<db.DbDebtAccountMeta | null> {
  return (
    (await db.first<db.DbDebtAccountMeta>(
      `SELECT * FROM debt_account_meta WHERE id = ? AND tombstone = 0`,
      [accountId],
    )) ?? null
  );
}

/**
 * Upsert the manual minimum payment due for an account (v1 UI source).
 */
export async function setDebtMinimumPayment({
  accountId,
  minimumPayment,
  month = monthUtils.currentMonth(),
}: {
  accountId: AccountEntity['id'];
  minimumPayment: number | null;
  month?: string;
}): Promise<db.DbDebtAccountMeta> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const safeMinimum =
    minimumPayment == null
      ? null
      : safeNumber(Math.max(0, Math.round(minimumPayment)));
  const dbMonth = toDbMonth(month);

  const existing = await db.first<db.DbDebtAccountMeta>(
    `SELECT * FROM debt_account_meta WHERE id = ?`,
    [accountId],
  );

  if (existing) {
    await db.update('debt_account_meta', {
      id: accountId,
      minimum_payment: safeMinimum,
      minimum_payment_month: safeMinimum == null ? null : dbMonth,
      tombstone: 0,
    });
  } else {
    await db.insert('debt_account_meta', {
      id: accountId,
      minimum_payment: safeMinimum,
      minimum_payment_month: safeMinimum == null ? null : dbMonth,
      tombstone: 0,
    });
  }

  const meta = await getDebtAccountMeta(accountId);
  if (!meta) {
    throw new Error(`Failed to read debt_account_meta for ${accountId}`);
  }
  return meta;
}

/**
 * Upsert paydown plan targets on the account (config only — Planned
 * assigns that fulfill the plan happen on the budget screen).
 */
export async function setDebtPaydownPlan({
  accountId,
  monthlyExtra,
  targetMonth,
}: {
  accountId: AccountEntity['id'];
  monthlyExtra: number | null;
  targetMonth: string | null;
}): Promise<db.DbDebtAccountMeta> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const safeExtra =
    monthlyExtra == null
      ? null
      : safeNumber(Math.max(0, Math.round(monthlyExtra)));
  const safeTarget =
    targetMonth == null || targetMonth === '' ? null : toDbMonth(targetMonth);

  const existing = await db.first<db.DbDebtAccountMeta>(
    `SELECT * FROM debt_account_meta WHERE id = ?`,
    [accountId],
  );

  if (existing) {
    await db.update('debt_account_meta', {
      id: accountId,
      plan_monthly_extra: safeExtra,
      plan_target_month: safeTarget,
      tombstone: 0,
    });
  } else {
    await db.insert('debt_account_meta', {
      id: accountId,
      minimum_payment: null,
      minimum_payment_month: null,
      plan_monthly_extra: safeExtra,
      plan_target_month: safeTarget,
      tombstone: 0,
    });
  }

  const meta = await getDebtAccountMeta(accountId);
  if (!meta) {
    throw new Error(`Failed to read debt_account_meta for ${accountId}`);
  }
  return meta;
}

/**
 * Turn off debt tracking for an account. Leaves historical `debt_history`
 * and `debt_budgets` rows intact for audit / re-enable.
 */
export async function disableDebtTracking({
  accountId,
}: {
  accountId: AccountEntity['id'];
}): Promise<void> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  await db.updateAccount({
    id: accountId,
    debt_tracking: 0,
  });
}

/**
 * Debt payments posted this month onto the account (positive cents).
 */
export function getDebtPaymentsForMonth(
  accountId: AccountEntity['id'],
  month: string,
): number {
  const { start, end } = monthUtils.bounds(month);
  const rows = db.runQuery<{ amount: number | null }>(
    `SELECT SUM(amount) as amount FROM v_transactions_internal_alive t
     WHERE t.date >= ${start} AND t.date <= ${end}
       AND t.account = '${accountId}' AND t.is_debt_payment = 1`,
    [],
    true,
  );
  return Math.max(0, rows[0]?.amount || 0);
}

/**
 * Extra paid this cycle: debt payments beyond payment Available for the
 * month (`max(0, payments − Funded − Planned)`).
 */
export function getExtraPaidThisCycle(
  accountId: AccountEntity['id'],
  month: string = monthUtils.currentMonth(),
): number {
  const { available } = getPaymentAvailableBalances({
    account: accountId,
    month,
  });
  // available = funded + planned − payments; extra is the overshoot.
  return Math.max(0, -available);
}

/** On-budget accounts with debt tracking enabled (sorted by id). */
export function getDebtTrackedAccountIds(): string[] {
  const rows = db.runQuery<{ id: string }>(
    `SELECT id FROM accounts
      WHERE tombstone = 0 AND offbudget = 0 AND debt_tracking = 1`,
    [],
    true,
  );
  return rows.map(row => row.id).sort();
}

/**
 * Create per-account payment Available sheet cells for a month:
 * `debt-budget-*` (Planned, static — in total-budgeted),
 * `debt-funded-*` (Funded, static — NOT in total-budgeted),
 * `debt-sum-amount-*` (debt payments, expense sign),
 * `debt-leftover-*` (Planned remaining after Funded-first payments —
 *   Planned remaining (Card payments); excludes Funded so Funded spend is not double-
 *   counted as a Planned leftover),
 * `debt-payment-available-*` (Planned + Funded − payments).
 */
export function createDebtAccountCells(
  accountId: AccountEntity['id'],
  sheetName: string,
  month: string,
): void {
  const { start, end } = monthUtils.bounds(month);

  sheet.get().createStatic(sheetName, `debt-budget-${accountId}`, 0);
  if (sheet.get().getCellValue(sheetName, `debt-budget-${accountId}`) == null) {
    sheet.get().set(resolveName(sheetName, `debt-budget-${accountId}`), 0);
  }

  sheet.get().createStatic(sheetName, `debt-funded-${accountId}`, 0);
  if (sheet.get().getCellValue(sheetName, `debt-funded-${accountId}`) == null) {
    sheet.get().set(resolveName(sheetName, `debt-funded-${accountId}`), 0);
  }

  sheet.get().createDynamic(sheetName, `debt-sum-amount-${accountId}`, {
    initialValue: 0,
    run: () => {
      // Debt payments onto the card are positive inflows; negate so leftover
      // matches expense categories (`budget + spent`).
      const rows = db.runQuery<{ amount: number }>(
        `SELECT SUM(amount) as amount FROM v_transactions_internal_alive t
         WHERE t.date >= ${start} AND t.date <= ${end}
           AND t.account = '${accountId}' AND t.is_debt_payment = 1`,
        [],
        true,
      );
      const amount = rows[0]?.amount || 0;
      return -(amount || 0);
    },
  });

  // Planned remaining (Card payments) = Planned remaining after payments draw Funded first.
  // Funded must not inflate this cell (soft-deprecation double-count guard).
  sheet.get().createDynamic(sheetName, `debt-leftover-${accountId}`, {
    initialValue: 0,
    dependencies: [
      `debt-budget-${accountId}`,
      `debt-funded-${accountId}`,
      `debt-sum-amount-${accountId}`,
    ],
    run: (planned: unknown, funded: unknown, spent: unknown) => {
      const payments = -number(spent);
      const fromPlanned = Math.max(0, payments - number(funded));
      return safeNumber(number(planned) - fromPlanned);
    },
  });

  // True payment Available ledger (account surface / pay CTAs).
  sheet.get().createDynamic(sheetName, `debt-payment-available-${accountId}`, {
    initialValue: 0,
    dependencies: [
      `debt-budget-${accountId}`,
      `debt-funded-${accountId}`,
      `debt-sum-amount-${accountId}`,
    ],
    run: (planned: unknown, funded: unknown, spent: unknown) =>
      safeNumber(number(planned) + number(funded) + number(spent)),
  });
}

/**
 * Create Card payments group rollup cells. Always created (even with empty
 * deps → 0) so `total-budgeted` can list a stable `debt-group-budget` dep.
 */
export function createDebtGroupCells(
  sheetName: string,
  accountIds: string[],
): void {
  sheet.get().createDynamic(sheetName, 'debt-group-budget', {
    initialValue: 0,
    dependencies: accountIds.map(id => `debt-budget-${id}`),
    run: sumAmounts,
  });

  sheet.get().createDynamic(sheetName, 'debt-group-sum-amount', {
    initialValue: 0,
    dependencies: accountIds.map(id => `debt-sum-amount-${id}`),
    run: sumAmounts,
  });

  sheet.get().createDynamic(sheetName, 'debt-group-leftover', {
    initialValue: 0,
    dependencies: accountIds.map(id => `debt-leftover-${id}`),
    run: sumAmounts,
  });
}

export function syncDebtGroupDependencies(
  months: Iterable<string>,
  accountId: AccountEntity['id'],
  enabled: boolean,
): void {
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    const deps = [
      [`debt-group-budget`, `debt-budget-${accountId}`],
      [`debt-group-sum-amount`, `debt-sum-amount-${accountId}`],
      [`debt-group-leftover`, `debt-leftover-${accountId}`],
    ] as const;

    for (const [groupCell, leafCell] of deps) {
      if (!sheet.get().hasCell(resolveName(sheetName, groupCell))) {
        continue;
      }
      if (enabled) {
        sheet.get().addDependencies(sheetName, groupCell, [leafCell]);
      } else {
        sheet.get().removeDependencies(sheetName, groupCell, [leafCell]);
      }
    }
  }
}

/**
 * Upsert the end-of-month (or last-known-in-month) tracked debt amount
 * for an account. Rows sync via normal LWW cell messages.
 */
export async function upsertDebtHistory({
  accountId,
  month,
  amount,
}: {
  accountId: AccountEntity['id'];
  /** `YYYY-MM` or integer `YYYYMM`. */
  month: string | number;
  amount: number;
}): Promise<void> {
  const dbMonth = typeof month === 'number' ? month : toDbMonth(month);
  const id = debtHistoryId(dbMonth, accountId);

  const existing = db.firstSync<Pick<db.DbDebtHistory, 'id'>>(
    `SELECT id FROM debt_history WHERE id = ?`,
    [id],
  );

  if (existing) {
    await db.update('debt_history', { id, amount });
    return;
  }

  await db.insert('debt_history', {
    id,
    account: accountId,
    month: dbMonth,
    amount,
  });
}

/**
 * Read debt history for an account, optionally filtered to one month.
 * Results are ordered by month ascending.
 */
export async function getDebtHistory(
  accountId: AccountEntity['id'],
  month?: string | number,
): Promise<db.DbDebtHistory[]> {
  if (month != null) {
    const dbMonth = typeof month === 'number' ? month : toDbMonth(month);
    const row = await db.first<db.DbDebtHistory>(
      `SELECT * FROM debt_history WHERE account = ? AND month = ?`,
      [accountId, dbMonth],
    );
    return row ? [row] : [];
  }

  return db.all<db.DbDebtHistory>(
    `SELECT * FROM debt_history WHERE account = ? ORDER BY month ASC`,
    [accountId],
  );
}

/**
 * Clamp and persist `tracked_debt`, then upsert `debt_history` for the
 * mutation's month (defaults to the current budget month).
 */
export async function setTrackedDebt({
  accountId,
  amount,
  balance,
  month = monthUtils.currentMonth(),
}: {
  accountId: AccountEntity['id'];
  amount: number;
  balance: number;
  /** Mutation month as `YYYY-MM` (defaults to current month). */
  month?: string;
}): Promise<number> {
  const trackedDebt = clampTrackedDebt(amount, balance);

  await batchMessages(async () => {
    await db.updateAccount({
      id: accountId,
      tracked_debt: trackedDebt,
    });
    await upsertDebtHistory({
      accountId,
      month,
      amount: trackedDebt,
    });
  });

  return trackedDebt;
}

export type CategorySpendByAccount = {
  categoryId: string;
  /** Budgeted amount for the month (integer cents). */
  budgeted: number;
  /** Carry-in from the previous month (envelope leftover-pos / carryover leftover). */
  carryIn: number;
  /**
   * Net categorized spend per on-budget account for this category/month.
   * Expense amounts are negative (same sign as transactions).
   */
  spendByAccount: Map<string, number> | Record<string, number>;
};

export type DebtAttribution = {
  /** Unfunded spend accrued to each debt-tracked account (positive cents). */
  byAccount: Map<string, number>;
  /**
   * Funded debt-tracked spend per account (positive cents) — category
   * capacity covered this spend; these dollars move into payment Available
   * (Funded) without changing To Budget.
   */
  fundedByAccount: Map<string, number>;
  /** Debt-attributed overspend per category (positive cents). */
  byCategory: Map<string, number>;
};

function spendMap(
  spendByAccount: CategorySpendByAccount['spendByAccount'],
): Map<string, number> {
  return spendByAccount instanceof Map
    ? spendByAccount
    : new Map(Object.entries(spendByAccount));
}

/**
 * Waterfill: non-debt-account spend consumes category capacity first,
 * then debt-tracked accounts (stable account-id order). Returns:
 * - unfunded amounts → accrue to `tracked_debt`, excluded from
 *   envelope `last-month-overspend`
 * - funded amounts → payment Available (Funded), To Budget net-neutral
 */
export function computeDebtAttribution(
  categories: CategorySpendByAccount[],
  debtTrackedAccountIds: Iterable<string>,
): DebtAttribution {
  const debtIds = [...new Set(debtTrackedAccountIds)].sort();
  const debtSet = new Set(debtIds);
  const byAccount = new Map<string, number>(debtIds.map(id => [id, 0]));
  const fundedByAccount = new Map<string, number>(debtIds.map(id => [id, 0]));
  const byCategory = new Map<string, number>();

  for (const category of categories) {
    const spends = spendMap(category.spendByAccount);
    let remaining = category.budgeted + category.carryIn;

    const nonDebtAccountIds = [...spends.keys()]
      .filter(id => !debtSet.has(id))
      .sort();

    for (const accountId of nonDebtAccountIds) {
      remaining += spends.get(accountId) || 0;
    }

    let categoryUnfunded = 0;
    for (const accountId of debtIds) {
      const spend = spends.get(accountId) || 0;
      // Only expense (negative) spend can create unfunded debt / Funded.
      // Same-cycle refunds (positive) restore capacity and are handled by
      // netting into remaining; they reduce gross spend so settle's funded
      // recompute stays correct without a separate credit path here.
      if (spend >= 0) {
        remaining += spend;
        continue;
      }

      const expense = -spend;
      let unfunded = 0;
      if (remaining >= 0) {
        const after = remaining + spend;
        if (after < 0) {
          unfunded = -after;
        }
        remaining = after;
      } else {
        unfunded = expense;
        remaining += spend;
      }

      const funded = expense - unfunded;
      if (funded > 0) {
        fundedByAccount.set(
          accountId,
          (fundedByAccount.get(accountId) || 0) + funded,
        );
      }
      if (unfunded > 0) {
        byAccount.set(accountId, (byAccount.get(accountId) || 0) + unfunded);
        categoryUnfunded += unfunded;
      }
    }

    byCategory.set(category.categoryId, categoryUnfunded);
  }

  return { byAccount, fundedByAccount, byCategory };
}

function getAccountBalanceSync(accountId: string): number {
  const result = db.firstSync<{ balance: number | null }>(
    `SELECT sum(amount) as balance FROM transactions
     WHERE acct = ? AND isParent = 0 AND tombstone = 0`,
    [accountId],
  );
  return result?.balance ?? 0;
}

/**
 * On-budget categorized spend totals for a month, grouped by
 * category + account (same filters as `sum-amount` cells).
 */
export function getCategoryAccountSpendForMonth(
  month: string,
): Map<string, Map<string, number>> {
  const { start, end } = monthUtils.bounds(month);
  const rows = db.runQuery<{
    category: string;
    account: string;
    amount: number;
  }>(
    `SELECT t.category AS category,
            t.account AS account,
            SUM(t.amount) AS amount
       FROM v_transactions_internal_alive t
       LEFT JOIN accounts a ON a.id = t.account
      WHERE t.date >= ${start} AND t.date <= ${end}
        AND t.category IS NOT NULL
        AND a.offbudget = 0
      GROUP BY t.category, t.account`,
    [],
    true,
  );

  const byCategory = new Map<string, Map<string, number>>();
  for (const row of rows) {
    let byAccount = byCategory.get(row.category);
    if (!byAccount) {
      byAccount = new Map();
      byCategory.set(row.category, byAccount);
    }
    byAccount.set(row.account, row.amount || 0);
  }
  return byCategory;
}

/**
 * Category carry-in for the next month (Tweak A).
 *
 * - Rollover **on:** full previous leftover, including overspend
 *   (“pay yourself back” in-category). Debt tracking must not strip
 *   the unfunded card slice from this value.
 * - Rollover **off:** envelope uses leftover-pos (negatives do not
 *   carry); tracking carries 0. Unfunded card spend still accrues to
 *   `tracked_debt` and is excluded from `last-month-overspent` (Tweak B).
 */
export function categoryCarryIn({
  prevCarryover,
  prevLeftover,
  prevLeftoverPos = 0,
  budgetType,
}: {
  prevCarryover: unknown;
  prevLeftover: unknown;
  prevLeftoverPos?: unknown;
  budgetType: string;
}): number {
  if (!prevCarryover) {
    if (budgetType === 'envelope') {
      return Number(prevLeftoverPos) || 0;
    }
    return 0;
  }

  return Number(prevLeftover) || 0;
}

/**
 * @deprecated Prefer {@link categoryCarryIn}. Kept as a named alias so
 * older call sites / comments referring to the partitioned strip still
 * resolve during the Tweak A cutover.
 */
export function carryInExcludingDebtOverspend({
  prevCarryover,
  prevLeftover,
  prevLeftoverPos = 0,
  budgetType,
}: {
  categoryId?: string;
  prevMonth?: string;
  prevSheetName?: string;
  prevCarryover: unknown;
  prevLeftover: unknown;
  prevLeftoverPos?: unknown;
  budgetType: string;
}): number {
  return categoryCarryIn({
    prevCarryover,
    prevLeftover,
    prevLeftoverPos,
    budgetType,
  });
}

function readCarryIn(
  categoryId: string,
  prevSheetName: string,
  budgetType: string,
): number {
  const prevCarryover = sheet
    .get()
    .getCellValue(prevSheetName, `carryover-${categoryId}`);
  const prevLeftover =
    sheet.get().getCellValue(prevSheetName, `leftover-${categoryId}`) ?? 0;
  const prevLeftoverPos =
    sheet.get().getCellValue(prevSheetName, `leftover-pos-${categoryId}`) ?? 0;

  return categoryCarryIn({
    prevCarryover,
    prevLeftover,
    prevLeftoverPos,
    budgetType,
  });
}

/**
 * Debt-attributed overspend for one expense category in a month
 * (positive cents). Used by the envelope `debt-excluded-overspend-*` cell.
 */
export function computeCategoryDebtExcludedOverspend(
  categoryId: string,
  month: string,
  budgeted: number,
  carryIn: number,
): number {
  const debtIds = getDebtTrackedAccountIds();
  if (debtIds.length === 0) {
    return 0;
  }

  const spendByCategory = getCategoryAccountSpendForMonth(month);
  const spendByAccount = spendByCategory.get(categoryId) || new Map();
  const { byCategory } = computeDebtAttribution(
    [{ categoryId, budgeted, carryIn, spendByAccount }],
    debtIds,
  );
  return byCategory.get(categoryId) || 0;
}

function sumDebtPaymentsForMonth(accountId: string, month: string): number {
  const { start, end } = monthUtils.bounds(month);
  const row = db.firstSync<{ amount: number | null }>(
    `SELECT SUM(amount) AS amount
       FROM v_transactions_internal_alive t
      WHERE t.account = ?
        AND t.is_debt_payment = 1
        AND t.amount > 0
        AND t.date >= ${start} AND t.date <= ${end}`,
    [accountId],
  );
  return row?.amount ?? 0;
}

/**
 * Positive categorized amounts on a debt-tracked account for a month
 * (refunds / returns). Same-cycle refunds also net into spend used by
 * accrual; later-cycle credits against prior `tracked_debt` are handled
 * separately via {@link laterCycleRefundAgainstPrior}.
 */
export function sumCategorizedRefundsForMonth(
  accountId: string,
  month: string,
): number {
  const { start, end } = monthUtils.bounds(month);
  const row = db.firstSync<{ amount: number | null }>(
    `SELECT SUM(t.amount) AS amount
       FROM v_transactions_internal_alive t
       LEFT JOIN categories c ON c.id = t.category
      WHERE t.account = ?
        AND t.category IS NOT NULL
        AND c.is_income = 0
        AND t.amount > 0
        AND t.date >= ${start} AND t.date <= ${end}`,
    [accountId],
  );
  return row?.amount ?? 0;
}

/**
 * How much of a month's categorized refunds should reduce prior-cycle
 * `tracked_debt`. Same-cycle refunds are already netted into monthly
 * accrual, so only the portion up to the prior baseline is applied here.
 */
export function laterCycleRefundAgainstPrior(
  baselineDebt: number,
  monthRefunds: number,
): number {
  return Math.min(Math.max(0, baselineDebt), Math.max(0, monthRefunds));
}

/**
 * Release Planned payment Available after a later-cycle refund that
 * reduced unfunded debt. Cap: `min(refundApplied, amount + prior release)`.
 * Idempotent via `refund_release` delta tracking — reducing Planned
 * `amount` returns money to To Budget (envelope) / unassigns (tracking).
 */
export async function applyDebtBudgetRefundRelease({
  accountId,
  month,
  refundApplied,
}: {
  accountId: AccountEntity['id'];
  month: string;
  refundApplied: number;
}): Promise<{ released: number; amount: number }> {
  const id = debtBudgetId(month, accountId);
  const row = db.firstSync<
    Pick<db.DbDebtBudget, 'id' | 'amount' | 'refund_release'>
  >(`SELECT id, amount, refund_release FROM debt_budgets WHERE id = ?`, [id]);

  if (!row) {
    return { released: 0, amount: 0 };
  }

  const prevRelease = row.refund_release || 0;
  const currentAmount = row.amount || 0;
  // Cap release to what was originally assigned (effective + already released).
  const originalAssigned = currentAmount + prevRelease;
  const newRelease = Math.min(Math.max(0, refundApplied), originalAssigned);
  const delta = newRelease - prevRelease;

  if (delta === 0) {
    return { released: newRelease, amount: currentAmount };
  }

  const newAmount = Math.max(0, currentAmount - delta);
  await db.update('debt_budgets', {
    id: row.id,
    amount: newAmount,
    refund_release: newRelease,
  });

  const spreadsheet = sheet.get();
  if (spreadsheet) {
    const sheetName = monthUtils.sheetForMonth(month);
    if (
      spreadsheet.hasCell(resolveName(sheetName, `debt-budget-${accountId}`))
    ) {
      spreadsheet.set(
        resolveName(sheetName, `debt-budget-${accountId}`),
        newAmount,
      );
    }
  }

  return { released: newRelease, amount: newAmount };
}

/**
 * Shrink Funded payment Available on a prior spend month after a
 * later-cycle refund has already covered unfunded debt (excess refund).
 *
 * Funded was never in `total-budgeted`, so this only clears leftover
 * Funded (after Funded-first payments) — it does **not** credit To Budget
 * (the categorized refund already restored category / To Budget capacity).
 * Re-settle is idempotent: waterfill rewrites Funded, then excess re-applies.
 */
export async function applyDebtFundedRefundRelease({
  accountId,
  month,
  refundExcess,
}: {
  accountId: AccountEntity['id'];
  month: string;
  refundExcess: number;
}): Promise<{ released: number; fundedAmount: number }> {
  const safeExcess = Math.max(0, Math.round(refundExcess));
  if (safeExcess <= 0) {
    return {
      released: 0,
      fundedAmount: getDebtFundedAmount({ account: accountId, month }),
    };
  }

  const funded = getDebtFundedAmount({ account: accountId, month });
  const payments = getDebtPaymentsForMonth(accountId, month);
  const fundedRemaining = Math.max(0, funded - Math.min(payments, funded));
  const take = Math.min(safeExcess, fundedRemaining);
  if (take <= 0) {
    return { released: 0, fundedAmount: funded };
  }

  const newFunded = funded - take;
  await setDebtFundedAmount({
    account: accountId,
    month,
    fundedAmount: newFunded,
  });
  return { released: take, fundedAmount: newFunded };
}

/**
 * Apply later-cycle refund excess against prior months' leftover Funded
 * (newest first). Returns total Funded cents released.
 */
export async function releaseFundedFromLaterCycleRefund({
  accountId,
  priorMonths,
  refundExcess,
}: {
  accountId: AccountEntity['id'];
  priorMonths: string[];
  refundExcess: number;
}): Promise<number> {
  let remaining = Math.max(0, Math.round(refundExcess));
  let releasedTotal = 0;
  for (const month of [...priorMonths].reverse()) {
    if (remaining <= 0) {
      break;
    }
    const { released } = await applyDebtFundedRefundRelease({
      accountId,
      month,
      refundExcess: remaining,
    });
    remaining -= released;
    releasedTotal += released;
  }
  return releasedTotal;
}

/**
 * Inbound transfer inflows for an account/month (positive cents). Used
 * by Case A historical replay when treating transfers as debt payments.
 */
export function sumInboundTransfersForMonth(
  accountId: string,
  month: string,
): number {
  const { start, end } = monthUtils.bounds(month);
  const row = db.firstSync<{ amount: number | null }>(
    `SELECT SUM(amount) AS amount
       FROM v_transactions_internal_alive t
      WHERE t.account = ?
        AND t.transfer_id IS NOT NULL
        AND t.amount > 0
        AND t.date >= ${start} AND t.date <= ${end}`,
    [accountId],
  );
  return row?.amount ?? 0;
}

function monthsForDebtAccrual(hintMonths?: Iterable<string>): string[] {
  const meta = sheet.get().meta();
  const created: string[] = meta.createdMonths ? [...meta.createdMonths] : [];
  const hints = hintMonths ? [...hintMonths] : [];
  const months = new Set<string>([...created, ...hints]);

  if (months.size === 0) {
    months.add(monthUtils.currentMonth());
  }

  return [...months].sort();
}

/** Earliest transaction month for an account, or null if none. */
export function getFirstTransactionMonth(
  accountId: AccountEntity['id'],
): string | null {
  const row = db.firstSync<{ date: number | null }>(
    `SELECT MIN(date) AS date FROM transactions
      WHERE acct = ? AND isParent = 0 AND tombstone = 0`,
    [accountId],
  );
  if (row?.date == null) {
    return null;
  }
  const date = String(row.date);
  return `${date.slice(0, 4)}-${date.slice(4, 6)}`;
}

/**
 * Net starting-balance transaction amount for an account (integer cents).
 * Negative when the account opened already owed.
 */
export function getOpeningBalanceAmount(
  accountId: AccountEntity['id'],
): number {
  const row = db.firstSync<{ amount: number | null }>(
    `SELECT SUM(amount) AS amount FROM transactions
      WHERE acct = ? AND starting_balance_flag = 1
        AND isParent = 0 AND tombstone = 0`,
    [accountId],
  );
  return row?.amount ?? 0;
}

type AccountDebtSeed = {
  seedMonth: number | null;
  seedAmount: number;
};

function getAccountDebtSeed(accountId: string): AccountDebtSeed {
  const account = db.firstSync<
    Pick<db.DbAccount, 'debt_seed_amount' | 'debt_seed_month'>
  >(`SELECT debt_seed_amount, debt_seed_month FROM accounts WHERE id = ?`, [
    accountId,
  ]);
  return {
    seedMonth: account?.debt_seed_month ?? null,
    seedAmount: account?.debt_seed_amount ?? 0,
  };
}

/**
 * Shared seed API for toggle-on, opening-balance, manual override, and
 * YNAB import. Idempotent for the same replace args. Always clamps.
 */
export async function seedTrackedDebt({
  accountId,
  amount,
  asOfMonth,
  mode,
  source,
}: {
  accountId: AccountEntity['id'];
  amount: number;
  asOfMonth: string;
  mode: DebtSeedMode;
  source: DebtSeedSource;
}): Promise<{
  trackedDebt: number;
  debtSeedAmount: number;
  debtSeedMonth: number;
  source: DebtSeedSource;
}> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const balance = getAccountBalanceSync(accountId);
  const currentTracked = account.tracked_debt ?? 0;
  const proposed = mode === 'add' ? currentTracked + amount : amount;
  const trackedDebt = clampTrackedDebt(proposed, balance);
  const debtSeedMonth = toDbMonth(asOfMonth);
  const debtSeedAmount =
    mode === 'add' ? (account.debt_seed_amount ?? 0) + amount : amount;

  await batchMessages(async () => {
    await db.updateAccount({
      id: accountId,
      debt_tracking: 1,
      tracked_debt: trackedDebt,
      debt_seed_amount: debtSeedAmount,
      debt_seed_month: debtSeedMonth,
    });
    await upsertDebtHistory({
      accountId,
      month: asOfMonth,
      amount: trackedDebt,
    });
  });

  return {
    trackedDebt,
    debtSeedAmount,
    debtSeedMonth,
    source,
  };
}

/**
 * Flag historical inbound transfers as debt payments so Case A replay
 * and live `settleDebtAccrual` stay consistent.
 */
export async function markInboundTransfersAsDebtPayments(
  accountId: AccountEntity['id'],
): Promise<number> {
  const rows = db.runQuery<{ id: string; transferred_id: string }>(
    `SELECT id, transferred_id FROM transactions
      WHERE acct = ?
        AND transferred_id IS NOT NULL
        AND amount > 0
        AND isParent = 0
        AND tombstone = 0
        AND (is_debt_payment IS NULL OR is_debt_payment = 0)`,
    [accountId],
    true,
  );

  await batchMessages(async () => {
    for (const row of rows) {
      await db.updateTransaction({
        id: row.id,
        is_debt_payment: 1,
      });
      if (row.transferred_id) {
        await db.updateTransaction({
          id: row.transferred_id,
          is_debt_payment: 1,
        });
      }
    }
  });

  return rows.length;
}

/**
 * Case A — enable debt tracking and replay history from first
 * transaction month through current. Best-effort: mixed-account
 * categories may not reconstruct perfectly.
 */
export async function enableDebtTrackingFromHistory({
  accountId,
  treatInboundTransfersAsPayments = true,
}: {
  accountId: AccountEntity['id'];
  treatInboundTransfersAsPayments?: boolean;
}): Promise<{
  trackedDebt: number;
  seedMonth: string | null;
  unexplainedBalance: number;
  openingBalanceAmount: number;
}> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const firstMonth = getFirstTransactionMonth(accountId);
  const seedMonth = firstMonth ?? monthUtils.currentMonth();
  const endMonth = monthUtils.currentMonth();
  const months = monthUtils.rangeInclusive(seedMonth, endMonth);

  if (treatInboundTransfersAsPayments) {
    await markInboundTransfersAsDebtPayments(accountId);
  }

  // Enable tracking without a seed baseline so settle can replay the
  // full history. Audit fields (seed amount 0 + first month) are written
  // after settle — seed_month means "as-of" for Case B/manual seeds and
  // would freeze that month at 0 if set beforehand.
  await db.updateAccount({
    id: accountId,
    debt_tracking: 1,
    debt_seed_amount: null,
    debt_seed_month: null,
  });

  await settleDebtAccrual(months);

  const refreshed = await db.getAccount(accountId);
  const trackedDebt = refreshed?.tracked_debt ?? 0;
  const openingBalanceAmount = getOpeningBalanceAmount(accountId);
  // Opening-balance debt cannot be reconstructed from category accrual.
  // Funded card spend legitimately leaves owed > tracked_debt, so only
  // report the opening-balance portion still missing from tracked debt.
  const openingOwed = maxTrackedDebtForBalance(openingBalanceAmount);
  const unexplainedBalance = Math.max(0, openingOwed - trackedDebt);

  await db.updateAccount({
    id: accountId,
    debt_seed_amount: 0,
    debt_seed_month: toDbMonth(seedMonth),
  });

  return {
    trackedDebt,
    seedMonth: firstMonth,
    unexplainedBalance,
    openingBalanceAmount,
  };
}

/**
 * Case B — seed tracked debt from a manual debt category's leftover
 * (absolute value of a negative leftover). Does not rewrite categories.
 */
export async function enableDebtTrackingFromCategory({
  accountId,
  categoryId,
  month = monthUtils.currentMonth(),
}: {
  accountId: AccountEntity['id'];
  categoryId: string;
  month?: string;
}): Promise<{
  trackedDebt: number;
  categoryLeftover: number;
  seedAmount: number;
}> {
  const account = await db.getAccount(accountId);
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const category = await db.first<{ id: string }>(
    `SELECT id FROM categories WHERE id = ? AND tombstone = 0`,
    [categoryId],
  );
  if (!category) {
    throw new Error(`Category ${categoryId} not found`);
  }

  const sheetName = monthUtils.sheetForMonth(month);
  const leftoverRaw = sheet
    .get()
    .getCellValueLoose(sheetName, `leftover-${categoryId}`);
  let categoryLeftover = Number(leftoverRaw);
  if (!Number.isFinite(categoryLeftover)) {
    // Sheet may not be hydrated (importer / unit tests): approximate
    // leftover as budgeted + spent for the month (no carry-in).
    const budgetType = getBudgetTypeFromSheet();
    const budgetTable =
      budgetType === 'tracking' ? 'reflect_budgets' : 'zero_budgets';
    const budgetRow = db.firstSync<{ amount: number | null }>(
      `SELECT amount FROM ${budgetTable} WHERE month = ? AND category = ?`,
      [toDbMonth(month), categoryId],
    );
    const { start, end } = monthUtils.bounds(month);
    const spendRow = db.firstSync<{ amount: number | null }>(
      `SELECT SUM(amount) AS amount FROM v_transactions_internal_alive
        WHERE category = ? AND date >= ${start} AND date <= ${end}`,
      [categoryId],
    );
    categoryLeftover = (budgetRow?.amount ?? 0) + (spendRow?.amount ?? 0);
  }
  // Negative leftover → positive debt seed.
  const seedAmount = Math.max(0, -categoryLeftover);

  const result = await seedTrackedDebt({
    accountId,
    amount: seedAmount,
    asOfMonth: month,
    mode: 'replace',
    source: 'toggle-case-b',
  });

  return {
    trackedDebt: result.trackedDebt,
    categoryLeftover,
    seedAmount,
  };
}

/**
 * Opening-balance / manual seed when Case A leaves unexplained owed
 * balance (typical for negative starting balance with no overspend).
 * Defaults to seeding the full owed balance.
 */
export async function seedDebtFromOpeningBalance({
  accountId,
  amount,
  asOfMonth,
  mode = 'replace',
}: {
  accountId: AccountEntity['id'];
  amount?: number;
  asOfMonth?: string;
  mode?: DebtSeedMode;
}): Promise<{
  trackedDebt: number;
  debtSeedAmount: number;
  debtSeedMonth: number;
  source: DebtSeedSource;
}> {
  const balance = getAccountBalanceSync(accountId);
  const seedAmount =
    amount != null ? amount : maxTrackedDebtForBalance(balance);
  const month =
    asOfMonth ??
    getFirstTransactionMonth(accountId) ??
    monthUtils.currentMonth();

  return seedTrackedDebt({
    accountId,
    amount: seedAmount,
    asOfMonth: month,
    mode,
    source: 'opening-balance',
  });
}

/** Serialize settles so overlapping triggers cannot apply a stale write. */
let settleQueue: Promise<void> = Promise.resolve();

/**
 * Recompute `tracked_debt` for debt-tracked accounts from month accruals
 * minus debt-payment inflows. Idempotent with the payment transfer hooks:
 * both paths converge on the same clamped value.
 */
export async function settleDebtAccrual(
  hintMonths?: Iterable<string>,
): Promise<void> {
  const run = settleQueue.then(() => settleDebtAccrualNow(hintMonths));
  // Keep the queue alive even if a settle fails.
  settleQueue = run.catch(() => undefined);
  await run;
}

async function settleDebtAccrualNow(
  hintMonths?: Iterable<string>,
): Promise<void> {
  const debtIds = getDebtTrackedAccountIds();
  if (debtIds.length === 0) {
    return;
  }

  const months = monthsForDebtAccrual(hintMonths);
  const budgetType = getBudgetTypeFromSheet();
  const debtSet = new Set(debtIds);
  const seeds = new Map(
    debtIds.map(id => [id, getAccountDebtSeed(id)] as const),
  );

  if (months.length === 0) {
    return;
  }

  const runningByMonth = new Map<string, Map<string, number>>();
  const refundReleaseByMonth = new Map<string, Map<string, number>>();
  /** Refund cents left after covering prior unfunded — frees leftover Funded. */
  const fundedRefundExcessByMonth = new Map<string, Map<string, number>>();
  const fundedByMonth = new Map<string, Map<string, number>>();

  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    const prevSheetName = monthUtils.sheetForMonth(monthUtils.prevMonth(month));
    const spendByCategory = getCategoryAccountSpendForMonth(month);
    const dbMonth = toDbMonth(month);

    const expenseCategories = db.runQuery<{ id: string }>(
      `SELECT id FROM categories WHERE tombstone = 0 AND is_income = 0`,
      [],
      true,
    );

    const budgetTable =
      budgetType === 'tracking' ? 'reflect_budgets' : 'zero_budgets';

    const inputs: CategorySpendByAccount[] = expenseCategories.map(cat => {
      // Prefer the persisted budget row so accrual matches setBudget even
      // when sheet static cells have not been refreshed yet.
      const row = db.firstSync<{ amount: number | null }>(
        `SELECT amount FROM ${budgetTable} WHERE month = ? AND category = ?`,
        [dbMonth, cat.id],
      );
      const budgeted =
        row?.amount ??
        Number(sheet.get().getCellValueLoose(sheetName, `budget-${cat.id}`)) ??
        0;
      const carryIn = readCarryIn(cat.id, prevSheetName, budgetType);
      return {
        categoryId: cat.id,
        budgeted: budgeted || 0,
        carryIn,
        spendByAccount: spendByCategory.get(cat.id) || new Map(),
      };
    });

    const { byAccount, fundedByAccount } = computeDebtAttribution(
      inputs,
      debtSet,
    );
    const monthIndex = months.indexOf(month);
    const priorMonth = monthIndex > 0 ? months[monthIndex - 1] : null;
    const runningThisMonth = new Map<string, number>();
    const refundAgainstPriorByAccount = new Map<string, number>();
    const fundedRefundExcessByAccount = new Map<string, number>();
    fundedByMonth.set(month, new Map(fundedByAccount));

    for (const accountId of debtIds) {
      const seed = seeds.get(accountId)!;
      // Positive seed_amount is an as-of baseline (Case B / opening /
      // manual). seed_amount 0 with a seed_month is Case A audit only
      // and must not freeze accrual.
      const hasAsOfSeed = seed.seedMonth != null && seed.seedAmount > 0;

      if (hasAsOfSeed && dbMonth < seed.seedMonth!) {
        continue;
      }

      // As-of seed month: keep the seeded value. Accrual applies only in
      // later months so we do not double-count spend already in the seed.
      if (hasAsOfSeed && dbMonth === seed.seedMonth) {
        runningThisMonth.set(accountId, seed.seedAmount);
        continue;
      }

      const monthAccrual = byAccount.get(accountId) || 0;
      const monthPayments = sumDebtPaymentsForMonth(accountId, month);
      const monthRefunds = sumCategorizedRefundsForMonth(accountId, month);

      let baseline = 0;
      if (priorMonth && runningByMonth.get(priorMonth)?.has(accountId)) {
        baseline = runningByMonth.get(priorMonth)!.get(accountId) || 0;
      } else if (hasAsOfSeed) {
        // Seed month was before the settled range — start from seed.
        baseline = seed.seedAmount;
      }

      // Later-cycle refunds reduce prior debt; same-cycle refunds are
      // already netted into monthAccrual via waterfill spend.
      const refundAgainstPrior = laterCycleRefundAgainstPrior(
        baseline,
        monthRefunds,
      );
      // Anything beyond prior unfunded frees leftover Funded (not To Budget).
      const refundExcessForFunded = Math.max(
        0,
        monthRefunds - refundAgainstPrior,
      );

      runningThisMonth.set(
        accountId,
        Math.max(
          0,
          baseline + monthAccrual - monthPayments - refundAgainstPrior,
        ),
      );
      refundAgainstPriorByAccount.set(accountId, refundAgainstPrior);
      fundedRefundExcessByAccount.set(accountId, refundExcessForFunded);
    }

    runningByMonth.set(month, runningThisMonth);
    refundReleaseByMonth.set(month, refundAgainstPriorByAccount);
    fundedRefundExcessByMonth.set(month, fundedRefundExcessByAccount);
  }

  const latestMonth = months[months.length - 1]!;

  // Apply later-cycle refund excess against prior months' leftover Funded
  // in memory (newest first) so a single Funded write stays race-free.
  for (let i = 0; i < months.length; i++) {
    const month = months[i]!;
    const excesses = fundedRefundExcessByMonth.get(month);
    if (!excesses) {
      continue;
    }
    const priorMonths = months.slice(0, i);
    if (priorMonths.length === 0) {
      continue;
    }
    for (const [accountId, refundExcess] of excesses) {
      let remaining = Math.max(0, refundExcess);
      for (const prior of [...priorMonths].reverse()) {
        if (remaining <= 0) {
          break;
        }
        const fundedMap = fundedByMonth.get(prior);
        if (!fundedMap) {
          continue;
        }
        const funded = fundedMap.get(accountId) || 0;
        const payments = sumDebtPaymentsForMonth(accountId, prior);
        const fundedRemaining = Math.max(
          0,
          funded - Math.min(payments, funded),
        );
        const take = Math.min(remaining, fundedRemaining);
        if (take > 0) {
          fundedMap.set(accountId, funded - take);
          remaining -= take;
        }
      }
    }
  }

  // Use a sync batch callback (no `await` inside). An async callback yields on
  // every `await` while `IS_BATCHING` is true, so unrelated writes like
  // `setBudget` get swallowed into this batch and their sheet cascade can race
  // `waitOnSpreadsheet` — leaving dependents (group-budget / to-budget) stale.
  await batchMessages(() => {
    for (const month of months) {
      const running = runningByMonth.get(month);
      if (!running) {
        continue;
      }
      for (const accountId of debtIds) {
        if (!running.has(accountId)) {
          continue;
        }
        void upsertDebtHistory({
          accountId,
          month,
          amount: running.get(accountId) || 0,
        });
      }

      const releases = refundReleaseByMonth.get(month);
      if (releases) {
        for (const [accountId, refundApplied] of releases) {
          // Always run (including 0) so deleting a refund restores budget.
          // Fire-and-forget like other writes in this sync batch callback.
          void applyDebtBudgetRefundRelease({
            accountId,
            month,
            refundApplied,
          });
        }
      }

      const funded = fundedByMonth.get(month);
      if (funded) {
        for (const accountId of debtIds) {
          // Always write (including 0) so removing funded spend clears Funded.
          // Amounts already reflect later-cycle Funded release adjustments.
          void setDebtFundedAmount({
            account: accountId,
            month,
            fundedAmount: funded.get(accountId) || 0,
          });
        }
      }
    }

    for (const accountId of debtIds) {
      const latestRunning = runningByMonth.get(latestMonth);
      const proposed = latestRunning?.has(accountId)
        ? latestRunning.get(accountId) || 0
        : (seeds.get(accountId)?.seedAmount ?? 0);
      const balance = getAccountBalanceSync(accountId);
      // Persist live tracked_debt (and refresh latest-month history via clamp).
      const trackedDebt = clampTrackedDebt(proposed, balance);
      void db.updateAccount({
        id: accountId,
        tracked_debt: trackedDebt,
      });
      void upsertDebtHistory({
        accountId,
        month: latestMonth,
        amount: trackedDebt,
      });
    }
  });
}

/**
 * After budget sheet invalidation, settle debt accrual for months touched
 * by the change. Safe to call when no debt-tracked accounts exist.
 */
export async function settleDebtAccrualForChanges(
  months: string[],
): Promise<void> {
  if (getDebtTrackedAccountIds().length === 0) {
    return;
  }
  await settleDebtAccrual(months);
}
