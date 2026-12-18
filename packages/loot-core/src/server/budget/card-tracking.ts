import * as db from '#server/db';
import * as sheet from '#server/sheet';
import { resolveName } from '#server/spreadsheet/util';
import * as monthUtils from '#shared/months';
import { safeNumber } from '#shared/util';
import type { AccountEntity } from '#types/models';

import { number } from './util';

type SheetMeta = {
  createdMonths?: Set<string>;
  budgetType?: string;
  blankSheet?: string;
};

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

export type FundedCardSpend = {
  /** Funded tracked-card spend per account (positive cents). */
  fundedByAccount: Map<string, number>;
  /** Unfunded tracked-card spend per account (positive cents). */
  unfundedByAccount: Map<string, number>;
  /** Unfunded tracked-card spend per category (positive cents). */
  unfundedByCategory: Map<string, number>;
};

function spendMap(
  spendByAccount: CategorySpendByAccount['spendByAccount'],
): Map<string, number> {
  return spendByAccount instanceof Map
    ? spendByAccount
    : new Map(Object.entries(spendByAccount));
}

function isOnBudgetCreditAccount(
  account:
    | {
        type?: string | null;
        offbudget?: number | boolean | null;
        closed?: number | boolean | null;
        tombstone?: number | boolean | null;
      }
    | null
    | undefined,
): boolean {
  if (!account) {
    return false;
  }
  return (
    account.type === 'credit' &&
    account.offbudget !== 1 &&
    account.offbudget !== true &&
    account.closed !== 1 &&
    account.closed !== true &&
    account.tombstone !== 1 &&
    account.tombstone !== true
  );
}

function isTrackingOn(
  account: { debt_tracking?: number | boolean | null } | null | undefined,
): boolean {
  return account?.debt_tracking === 1 || account?.debt_tracking === true;
}

function fundedCellName(accountId: string): string {
  return `card-funded-${accountId}`;
}

function plannedCellName(accountId: string): string {
  return `card-planned-${accountId}`;
}

function paidCellName(accountId: string): string {
  return `card-paid-${accountId}`;
}

function fundedRemainingCellName(accountId: string): string {
  return `card-funded-remaining-${accountId}`;
}

function plannedRemainingCellName(accountId: string): string {
  return `card-planned-remaining-${accountId}`;
}

function reservedCellName(accountId: string): string {
  return `card-reserved-${accountId}`;
}

function unfundedAccountCellName(accountId: string): string {
  return `card-unfunded-${accountId}`;
}

function debtAccountCellName(accountId: string): string {
  return `card-debt-${accountId}`;
}

export function unfundedCategoryCellName(categoryId: string): string {
  return `card-unfunded-cat-${categoryId}`;
}

/**
 * Unfunded tracked-card overspend does not take next month's To Budget
 * unless the category is carrying the overspend (Rollover).
 */
export function excludedCategoryOverspend(
  leftover: unknown,
  carryover: unknown,
  unfunded: unknown,
): number {
  if (carryover) {
    return 0;
  }
  return Math.min(0, number(leftover) + number(unfunded));
}

/**
 * Payment dollars beyond Funded + Planned Available. Those extra
 * dollars pay down unfunded debt. Reserved leftovers stay non-negative.
 */
export function computeExtraPaid({
  paid,
  funded,
  planned,
  prevFundedRemaining,
  prevPlannedRemaining,
}: {
  paid: number;
  funded: number;
  planned: number;
  prevFundedRemaining: number;
  prevPlannedRemaining: number;
}): number {
  const reservedBefore =
    number(prevFundedRemaining) +
    number(funded) +
    number(prevPlannedRemaining) +
    number(planned);
  return Math.max(0, number(paid) - reservedBefore);
}

/**
 * Running unfunded debt: this month's unfunded spend plus last month,
 * minus extra payments beyond reserved. Not clamped to the account
 * balance — opening credits can leave unfunded larger than |balance|.
 */
export function computeUnfundedDebt(
  thisMonthUnfunded: number,
  prevDebt: number,
  extraPaid = 0,
): number {
  return Math.max(
    0,
    number(thisMonthUnfunded) + number(prevDebt) - number(extraPaid),
  );
}

export const CARD_GROUP_RESERVED = 'card-group-reserved';
export const CARD_GROUP_PLANNED = 'card-group-planned';

export type PaymentAvailableBalances = {
  /** This month's Funded spend (positive cents). */
  funded: number;
  /** This month's Planned assign (positive cents). */
  planned: number;
  /** Payments posted this month (positive cents). */
  paid: number;
  /** Remaining Funded after Funded-first payments. */
  fundedRemaining: number;
  /** Remaining Planned after Funded is exhausted. */
  plannedRemaining: number;
  /** Total reserved-to-pay leftover. */
  reserved: number;
};

/**
 * Payment Available ledger: Funded + Planned, payments spend Funded
 * first. Extra payment beyond available is ignored so leftovers stay
 * non-negative.
 */
export function computePaymentAvailable({
  funded,
  planned,
  prevFundedRemaining,
  prevPlannedRemaining,
  paid,
}: {
  funded: number;
  planned: number;
  prevFundedRemaining: number;
  prevPlannedRemaining: number;
  paid: number;
}): PaymentAvailableBalances {
  const fundedBefore = number(prevFundedRemaining) + number(funded);
  const plannedBefore = number(prevPlannedRemaining) + number(planned);
  const paidAmount = number(paid);
  const fundedRemaining = Math.max(0, fundedBefore - paidAmount);
  const paidAfterFunded = Math.max(0, paidAmount - fundedBefore);
  const plannedRemaining = Math.max(0, plannedBefore - paidAfterFunded);
  return {
    funded: number(funded),
    planned: number(planned),
    paid: paidAmount,
    fundedRemaining,
    plannedRemaining,
    reserved: fundedRemaining + plannedRemaining,
  };
}

/**
 * Remaining reserved-to-pay after this month's Funded + Planned, last
 * month's leftover, and payments (Funded first).
 */
export function computeReservedToPay(
  funded: number,
  planned: number,
  prevFundedRemaining: number,
  prevPlannedRemaining: number,
  paid: number,
): number {
  return computePaymentAvailable({
    funded,
    planned,
    prevFundedRemaining,
    prevPlannedRemaining,
    paid,
  }).reserved;
}

function toDbMonth(month: string): number {
  return parseInt(month.replace('-', ''), 10);
}

function cardPaymentBudgetId(
  month: string | number,
  accountId: AccountEntity['id'],
): string {
  const dbMonth = typeof month === 'number' ? month : toDbMonth(month);
  return `${dbMonth}-${accountId}`;
}

/** Read Planned assign for an account/month (cents). */
export function getCardPlanned({
  account,
  month,
}: {
  account: AccountEntity['id'];
  month: string;
}): number {
  const row = db.firstSync<Pick<db.DbCardPaymentBudget, 'amount'>>(
    `SELECT amount FROM card_payment_budgets WHERE month = ? AND account = ?`,
    [toDbMonth(month), account],
  );
  return row?.amount || 0;
}

/**
 * Upsert Planned payment Available for an account/month. Budget-screen
 * assignment only — consumes To Budget. Rejects non-tracked cards.
 */
export async function setCardPlanned({
  account,
  month,
  amount,
}: {
  account: AccountEntity['id'];
  month: string;
  amount: unknown;
}): Promise<void> {
  const safeAmount = safeNumber(typeof amount === 'number' ? amount : 0);
  if (safeAmount < 0) {
    throw new Error('Planned payment amount cannot be negative.');
  }

  const acct = db.firstSync<
    Pick<
      db.DbAccount,
      'id' | 'type' | 'offbudget' | 'closed' | 'tombstone' | 'debt_tracking'
    >
  >(`SELECT * FROM accounts WHERE id = ?`, [account]);
  const isClosed = acct?.closed === 1;
  if (!isOnBudgetCreditAccount(acct) || !isTrackingOn(acct) || isClosed) {
    throw new Error(
      'Planned payment can only be assigned on open tracked on-budget credit cards.',
    );
  }

  const dbMonth = toDbMonth(month);
  const id = cardPaymentBudgetId(dbMonth, account);
  const existing = db.firstSync<Pick<db.DbCardPaymentBudget, 'id'>>(
    `SELECT id FROM card_payment_budgets WHERE id = ?`,
    [id],
  );
  if (existing) {
    await db.update('card_payment_budgets', { id, amount: safeAmount });
    return;
  }
  await db.insert('card_payment_budgets', {
    id,
    month: dbMonth,
    account,
    amount: safeAmount,
  });
}

/** On-budget credit card ids (open or closed), stable order. */
export function getOnBudgetCreditCardIds(): string[] {
  const rows = db.runQuery<{ id: string }>(
    `SELECT id FROM accounts
      WHERE tombstone = 0 AND offbudget = 0 AND type = 'credit'
      ORDER BY id`,
    [],
    true,
  );
  return rows.map(row => row.id);
}

/** On-budget credit cards with tracking enabled, stable order. */
export function getTrackedCreditCardIds(): string[] {
  const rows = db.runQuery<{ id: string }>(
    `SELECT id FROM accounts
      WHERE tombstone = 0 AND offbudget = 0 AND closed = 0 AND type = 'credit'
        AND debt_tracking = 1
      ORDER BY id`,
    [],
    true,
  );
  return rows.map(row => row.id);
}

function getExpenseCategoryIds(): string[] {
  const rows = db.runQuery<{ id: string }>(
    `SELECT id FROM categories
      WHERE tombstone = 0 AND is_income = 0
      ORDER BY id`,
    [],
    true,
  );
  return rows.map(row => row.id);
}

function fundedDependencies(categoryIds: string[]): string[] {
  return categoryIds.flatMap(id => [`leftover-${id}`, `sum-amount-${id}`]);
}

/**
 * Waterfill: non-tracked spend consumes category capacity first, then
 * tracked cards (stable account-id order). Funded spend is reserved to
 * pay the card. Unfunded tracked-card overspend becomes unfunded debt
 * and is excluded from next month's To Budget.
 */
export function computeFundedCardSpend(
  categories: CategorySpendByAccount[],
  trackedAccountIds: Iterable<string>,
): FundedCardSpend {
  const trackedIds = [...new Set(trackedAccountIds)].sort();
  const trackedSet = new Set(trackedIds);
  const fundedByAccount = new Map<string, number>(
    trackedIds.map(id => [id, 0]),
  );
  const unfundedByAccount = new Map<string, number>(
    trackedIds.map(id => [id, 0]),
  );
  const unfundedByCategory = new Map<string, number>();

  for (const category of categories) {
    const spends = spendMap(category.spendByAccount);
    let remaining = category.budgeted + category.carryIn;
    let categoryUnfunded = 0;

    const nonTrackedAccountIds = [...spends.keys()]
      .filter(id => !trackedSet.has(id))
      .sort();

    for (const accountId of nonTrackedAccountIds) {
      remaining += spends.get(accountId) || 0;
    }

    for (const accountId of trackedIds) {
      const spend = spends.get(accountId) || 0;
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
        unfundedByAccount.set(
          accountId,
          (unfundedByAccount.get(accountId) || 0) + unfunded,
        );
        categoryUnfunded += unfunded;
      }
    }

    if (categoryUnfunded > 0) {
      unfundedByCategory.set(category.categoryId, categoryUnfunded);
    }
  }

  return { fundedByAccount, unfundedByAccount, unfundedByCategory };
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

function computeCardSpendForMonth(
  month: string,
  sheetName: string,
): FundedCardSpend {
  const trackedIds = getTrackedCreditCardIds();
  const expenseIds = getExpenseCategoryIds();
  const spendByCategory = getCategoryAccountSpendForMonth(month);

  const categories: CategorySpendByAccount[] = expenseIds.map(categoryId => {
    const leftover = number(
      sheet.get().getCellValue(sheetName, `leftover-${categoryId}`),
    );
    const spent = number(
      sheet.get().getCellValue(sheetName, `sum-amount-${categoryId}`),
    );
    return {
      categoryId,
      // leftover = capacity + spent, so this recovers budgeted + carry-in
      budgeted: leftover - spent,
      carryIn: 0,
      spendByAccount: spendByCategory.get(categoryId) || new Map(),
    };
  });

  return computeFundedCardSpend(categories, trackedIds);
}

/**
 * Transfers onto a tracked card this month (positive amount on the
 * card). Those payments spend reserved-to-pay. Cash advances (negative
 * on the card) are ignored. Parent split rows are skipped so child
 * amounts are not double-counted.
 */
export function getCardPaymentsForMonth(
  month: string,
  accountId: string,
): number {
  const { start, end } = monthUtils.bounds(month);
  const rows = db.runQuery<{ amount: number }>(
    `SELECT SUM(t.amount) AS amount
       FROM v_transactions_internal_alive t
      WHERE t.account = ?
        AND t.date >= ${start} AND t.date <= ${end}
        AND t.transfer_id IS NOT NULL
        AND t.amount > 0
        AND IFNULL(t.is_parent, 0) = 0`,
    [accountId],
    true,
  );
  return rows[0]?.amount || 0;
}

export function getReservedToPay(accountId: string, month: string): number {
  const sheetName = monthUtils.sheetForMonth(month);
  return number(
    sheet.get().getCellValue(sheetName, reservedCellName(accountId)),
  );
}

export function getUnfundedDebt(accountId: string, month: string): number {
  const sheetName = monthUtils.sheetForMonth(month);
  return number(
    sheet.get().getCellValue(sheetName, debtAccountCellName(accountId)),
  );
}

function monthFromTransactionDate(date: unknown): string | null {
  if (typeof date === 'number') {
    return monthUtils.monthFromDate(db.fromDateRepr(date));
  }
  if (typeof date === 'string' && date !== '') {
    return monthUtils.getMonth(date);
  }
  return null;
}

function sumTrackedCells(
  sheetName: string,
  cellName: (accountId: string) => string,
): number {
  return safeNumber(
    getTrackedCreditCardIds().reduce((total, id) => {
      return total + number(sheet.get().getCellValue(sheetName, cellName(id)));
    }, 0),
  );
}

function recreateDynamic(
  sheetName: string,
  cellName: string,
  opts: {
    initialValue: number;
    dependencies?: string[];
    run: (...args: unknown[]) => number;
  },
) {
  if (sheet.get().hasCell(resolveName(sheetName, cellName))) {
    sheet.get().voidCell(sheetName, cellName);
  }
  sheet.get().createDynamic(sheetName, cellName, {
    ...opts,
    refresh: true,
  });
}

function createGroupReservedCell(sheetName: string, accountIds: string[]) {
  recreateDynamic(sheetName, CARD_GROUP_RESERVED, {
    initialValue: 0,
    dependencies: accountIds.map(reservedCellName),
    run: () => sumTrackedCells(sheetName, reservedCellName),
  });
}

function createGroupPlannedCell(sheetName: string, accountIds: string[]) {
  recreateDynamic(sheetName, CARD_GROUP_PLANNED, {
    initialValue: 0,
    dependencies: accountIds.map(plannedCellName),
    run: () => sumTrackedCells(sheetName, plannedCellName),
  });

  // Existing months already have total-budgeted; include Planned so
  // assigns consume To Budget / tracking budgeted saved.
  if (sheet.get().hasCell(resolveName(sheetName, 'total-budgeted'))) {
    sheet
      .get()
      .addDependencies(sheetName, 'total-budgeted', [CARD_GROUP_PLANNED]);
  }
}

function createAccountCells(
  accountId: string,
  sheetName: string,
  prevSheetName: string,
  month: string,
  expenseIds: string[],
) {
  sheet.get().createDynamic(sheetName, fundedCellName(accountId), {
    initialValue: 0,
    dependencies: fundedDependencies(expenseIds),
    run: () => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      return (
        computeCardSpendForMonth(month, sheetName).fundedByAccount.get(
          accountId,
        ) || 0
      );
    },
  });

  sheet.get().createDynamic(sheetName, unfundedAccountCellName(accountId), {
    initialValue: 0,
    dependencies: fundedDependencies(expenseIds),
    run: () => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      return (
        computeCardSpendForMonth(month, sheetName).unfundedByAccount.get(
          accountId,
        ) || 0
      );
    },
  });

  sheet.get().createDynamic(sheetName, paidCellName(accountId), {
    initialValue: 0,
    run: () => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      return getCardPaymentsForMonth(month, accountId);
    },
  });

  // Planned is a static user assign (loaded from card_payment_budgets).
  sheet.get().createStatic(sheetName, plannedCellName(accountId), 0);

  recreateDynamic(sheetName, fundedRemainingCellName(accountId), {
    initialValue: 0,
    dependencies: [
      fundedCellName(accountId),
      plannedCellName(accountId),
      paidCellName(accountId),
      `${prevSheetName}!${fundedRemainingCellName(accountId)}`,
      `${prevSheetName}!${plannedRemainingCellName(accountId)}`,
    ],
    run: (
      funded: unknown,
      planned: unknown,
      paid: unknown,
      prevFundedRemaining: unknown,
      prevPlannedRemaining: unknown,
    ) => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      return safeNumber(
        computePaymentAvailable({
          funded: number(funded),
          planned: number(planned),
          prevFundedRemaining: number(prevFundedRemaining),
          prevPlannedRemaining: number(prevPlannedRemaining),
          paid: number(paid),
        }).fundedRemaining,
      );
    },
  });

  recreateDynamic(sheetName, plannedRemainingCellName(accountId), {
    initialValue: 0,
    dependencies: [
      fundedCellName(accountId),
      plannedCellName(accountId),
      paidCellName(accountId),
      `${prevSheetName}!${fundedRemainingCellName(accountId)}`,
      `${prevSheetName}!${plannedRemainingCellName(accountId)}`,
    ],
    run: (
      funded: unknown,
      planned: unknown,
      paid: unknown,
      prevFundedRemaining: unknown,
      prevPlannedRemaining: unknown,
    ) => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      return safeNumber(
        computePaymentAvailable({
          funded: number(funded),
          planned: number(planned),
          prevFundedRemaining: number(prevFundedRemaining),
          prevPlannedRemaining: number(prevPlannedRemaining),
          paid: number(paid),
        }).plannedRemaining,
      );
    },
  });

  recreateDynamic(sheetName, reservedCellName(accountId), {
    initialValue: 0,
    dependencies: [
      fundedRemainingCellName(accountId),
      plannedRemainingCellName(accountId),
    ],
    run: (fundedRemaining: unknown, plannedRemaining: unknown) =>
      safeNumber(number(fundedRemaining) + number(plannedRemaining)),
  });

  // Recreate so existing months pick up extra-payment reduction.
  recreateDynamic(sheetName, debtAccountCellName(accountId), {
    initialValue: 0,
    dependencies: [
      unfundedAccountCellName(accountId),
      `${prevSheetName}!${debtAccountCellName(accountId)}`,
      fundedCellName(accountId),
      plannedCellName(accountId),
      paidCellName(accountId),
      `${prevSheetName}!${fundedRemainingCellName(accountId)}`,
      `${prevSheetName}!${plannedRemainingCellName(accountId)}`,
    ],
    run: (
      unfunded: unknown,
      prevDebt: unknown,
      funded: unknown,
      planned: unknown,
      paid: unknown,
      prevFundedRemaining: unknown,
      prevPlannedRemaining: unknown,
    ) => {
      if (!getTrackedCreditCardIds().includes(accountId)) {
        return 0;
      }
      const extraPaid = computeExtraPaid({
        paid: number(paid),
        funded: number(funded),
        planned: number(planned),
        prevFundedRemaining: number(prevFundedRemaining),
        prevPlannedRemaining: number(prevPlannedRemaining),
      });
      return safeNumber(
        computeUnfundedDebt(number(unfunded), number(prevDebt), extraPaid),
      );
    },
  });
}

function createUnfundedCategoryCell(
  categoryId: string,
  sheetName: string,
  month: string,
) {
  sheet.get().createDynamic(sheetName, unfundedCategoryCellName(categoryId), {
    initialValue: 0,
    dependencies: [`leftover-${categoryId}`, `sum-amount-${categoryId}`],
    run: () =>
      computeCardSpendForMonth(month, sheetName).unfundedByCategory.get(
        categoryId,
      ) || 0,
  });
}

function addGroupDependency(sheetName: string, accountId: string) {
  const groupName = resolveName(sheetName, CARD_GROUP_RESERVED);
  if (!sheet.get().hasCell(groupName)) {
    createGroupReservedCell(sheetName, [accountId]);
    createGroupPlannedCell(sheetName, [accountId]);
    return;
  }
  sheet
    .get()
    .addDependencies(sheetName, CARD_GROUP_RESERVED, [
      reservedCellName(accountId),
    ]);
  if (sheet.get().hasCell(resolveName(sheetName, CARD_GROUP_PLANNED))) {
    sheet
      .get()
      .addDependencies(sheetName, CARD_GROUP_PLANNED, [
        plannedCellName(accountId),
      ]);
  } else {
    createGroupPlannedCell(sheetName, [accountId]);
  }
}

export function createBlankCardCells(sheetName: string, accountIds: string[]) {
  for (const accountId of accountIds) {
    sheet.get().createStatic(sheetName, plannedCellName(accountId), 0);
    sheet.get().createStatic(sheetName, fundedRemainingCellName(accountId), 0);
    sheet.get().createStatic(sheetName, plannedRemainingCellName(accountId), 0);
    sheet.get().createStatic(sheetName, reservedCellName(accountId), 0);
    sheet.get().createStatic(sheetName, unfundedAccountCellName(accountId), 0);
    sheet.get().createStatic(sheetName, debtAccountCellName(accountId), 0);
  }
  for (const categoryId of getExpenseCategoryIds()) {
    sheet
      .get()
      .createStatic(sheetName, unfundedCategoryCellName(categoryId), 0);
  }
}

export function createMonthCardCells(
  sheetName: string,
  prevSheetName: string,
  month: string,
) {
  const accountIds = getOnBudgetCreditCardIds();
  const expenseIds = getExpenseCategoryIds();
  createGroupReservedCell(sheetName, accountIds);
  createGroupPlannedCell(sheetName, accountIds);
  for (const categoryId of expenseIds) {
    createUnfundedCategoryCell(categoryId, sheetName, month);
  }
  for (const accountId of accountIds) {
    createAccountCells(accountId, sheetName, prevSheetName, month, expenseIds);
  }
}

function recomputeCardCells(months: Iterable<string>, accountIds: string[]) {
  const expenseIds = getExpenseCategoryIds();
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    for (const accountId of accountIds) {
      for (const cell of [
        fundedCellName(accountId),
        unfundedAccountCellName(accountId),
        paidCellName(accountId),
        fundedRemainingCellName(accountId),
        plannedRemainingCellName(accountId),
        reservedCellName(accountId),
        debtAccountCellName(accountId),
      ]) {
        const name = resolveName(sheetName, cell);
        if (sheet.get().hasCell(name)) {
          sheet.get().recompute(name);
        }
      }
    }
    for (const categoryId of expenseIds) {
      const name = resolveName(sheetName, unfundedCategoryCellName(categoryId));
      if (sheet.get().hasCell(name)) {
        sheet.get().recompute(name);
      }
    }
    for (const groupCell of [CARD_GROUP_RESERVED, CARD_GROUP_PLANNED]) {
      const groupName = resolveName(sheetName, groupCell);
      if (sheet.get().hasCell(groupName)) {
        sheet.get().recompute(groupName);
      }
    }
  }
}

function recomputePaidCell(month: string, accountId: string) {
  const name = resolveName(
    monthUtils.sheetForMonth(month),
    paidCellName(accountId),
  );
  if (sheet.get().hasCell(name)) {
    sheet.get().recompute(name);
  }
}

export function ensureAccountCardCells(
  months: Iterable<string>,
  accountId: string,
) {
  const expenseIds = getExpenseCategoryIds();
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    const prevSheetName = monthUtils.sheetForMonth(monthUtils.prevMonth(month));
    createAccountCells(accountId, sheetName, prevSheetName, month, expenseIds);
    addGroupDependency(sheetName, accountId);
  }

  const blankSheet = (sheet.get().meta() as SheetMeta).blankSheet;
  if (blankSheet) {
    sheet.get().createStatic(blankSheet, plannedCellName(accountId), 0);
    sheet.get().createStatic(blankSheet, fundedRemainingCellName(accountId), 0);
    sheet
      .get()
      .createStatic(blankSheet, plannedRemainingCellName(accountId), 0);
    sheet.get().createStatic(blankSheet, reservedCellName(accountId), 0);
    sheet.get().createStatic(blankSheet, unfundedAccountCellName(accountId), 0);
    sheet.get().createStatic(blankSheet, debtAccountCellName(accountId), 0);
  }
}

export function handleCardPaymentBudgetChange(budget: {
  month?: number;
  account?: string;
  amount?: number;
}) {
  if (budget.account && budget.month != null) {
    const sheetName = monthUtils.sheetForMonth(String(budget.month));
    sheet
      .get()
      .set(
        `${sheetName}!${plannedCellName(budget.account)}`,
        budget.amount || 0,
      );
  }
}

export function handleCardAccountChange(
  months: Iterable<string>,
  oldValue:
    | {
        id: string;
        type?: string | null;
        offbudget?: number | boolean | null;
        closed?: number | boolean | null;
        tombstone?: number | boolean | null;
        debt_tracking?: number | boolean | null;
      }
    | null
    | undefined,
  newValue: {
    id: string;
    type?: string | null;
    offbudget?: number | boolean | null;
    closed?: number | boolean | null;
    tombstone?: number | boolean | null;
    debt_tracking?: number | boolean | null;
  },
) {
  const wasCredit = isOnBudgetCreditAccount(oldValue);
  const isCredit = isOnBudgetCreditAccount(newValue);
  const trackingChanged = isTrackingOn(oldValue) !== isTrackingOn(newValue);

  if (isCredit) {
    ensureAccountCardCells(months, newValue.id);
  }

  if (isCredit || wasCredit) {
    if (trackingChanged || wasCredit !== isCredit || !oldValue) {
      recomputeCardCells(months, [
        newValue.id,
        ...(oldValue ? [oldValue.id] : []),
      ]);
    }
  }
}

const CARD_PAYMENT_FIELDS = new Set([
  'date',
  'acct',
  'amount',
  'transferred_id',
  'tombstone',
  'isParent',
]);

export function handleCardTransactionChange(
  transaction: {
    date?: number | string | null;
    acct?: string | null;
  },
  changedFields: Set<string>,
) {
  if (!transaction.acct) {
    return;
  }
  if (![...changedFields].some(field => CARD_PAYMENT_FIELDS.has(field))) {
    return;
  }

  const month = monthFromTransactionDate(transaction.date);
  if (!month) {
    return;
  }

  recomputePaidCell(month, transaction.acct);
}

export function handleCardCategoryChange(
  months: Iterable<string>,
  oldValue:
    | { id: string; is_income?: number; tombstone?: number }
    | null
    | undefined,
  newValue: { id: string; is_income?: number; tombstone?: number },
) {
  if (newValue.is_income) {
    return;
  }

  const added =
    newValue.tombstone === 0 && (!oldValue || oldValue.tombstone === 1);
  const removed =
    oldValue && oldValue.tombstone === 0 && newValue.tombstone === 1;

  if (!added && !removed) {
    return;
  }

  const accountIds = getOnBudgetCreditCardIds();
  const deps = fundedDependencies([newValue.id]);
  const blankSheet = (sheet.get().meta() as SheetMeta).blankSheet;
  if (added && blankSheet) {
    sheet
      .get()
      .createStatic(blankSheet, unfundedCategoryCellName(newValue.id), 0);
  }
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    if (added) {
      createUnfundedCategoryCell(newValue.id, sheetName, month);
    }
    for (const accountId of accountIds) {
      const fundedName = fundedCellName(accountId);
      const unfundedName = unfundedAccountCellName(accountId);
      for (const cell of [fundedName, unfundedName]) {
        if (!sheet.get().hasCell(resolveName(sheetName, cell))) {
          continue;
        }
        if (added) {
          sheet.get().addDependencies(sheetName, cell, deps);
        } else {
          sheet.get().removeDependencies(sheetName, cell, deps);
        }
      }
    }
  }
}

export function cardReservedValues(sheetName: string) {
  const accountIds = getOnBudgetCreditCardIds();
  function value(name: string) {
    const v = sheet.getCellValue(sheetName, name);
    return { value: v === '' ? 0 : v, name: resolveName(sheetName, name) };
  }

  const values = [];
  if (sheet.get().hasCell(resolveName(sheetName, CARD_GROUP_RESERVED))) {
    values.push(value(CARD_GROUP_RESERVED));
  }
  if (sheet.get().hasCell(resolveName(sheetName, CARD_GROUP_PLANNED))) {
    values.push(value(CARD_GROUP_PLANNED));
  }
  for (const accountId of accountIds) {
    if (
      sheet.get().hasCell(resolveName(sheetName, reservedCellName(accountId)))
    ) {
      values.push(value(reservedCellName(accountId)));
      values.push(value(fundedCellName(accountId)));
      values.push(value(plannedCellName(accountId)));
      values.push(value(fundedRemainingCellName(accountId)));
      values.push(value(plannedRemainingCellName(accountId)));
      values.push(value(paidCellName(accountId)));
      values.push(value(unfundedAccountCellName(accountId)));
      values.push(value(debtAccountCellName(accountId)));
    }
  }
  return values;
}
