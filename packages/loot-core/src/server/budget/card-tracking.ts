import * as db from '#server/db';
import * as sheet from '#server/sheet';
import { resolveName } from '#server/spreadsheet/util';
import * as monthUtils from '#shared/months';
import { safeNumber } from '#shared/util';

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

function reservedCellName(accountId: string): string {
  return `card-reserved-${accountId}`;
}

export const CARD_GROUP_RESERVED = 'card-group-reserved';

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
 * tracked cards (stable account-id order). Only the funded slice of
 * tracked-card spend is returned — unfunded overspend is left to
 * current Actual leftover / next-month To Budget.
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

  for (const category of categories) {
    const spends = spendMap(category.spendByAccount);
    let remaining = category.budgeted + category.carryIn;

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
    }
  }

  return { fundedByAccount };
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

function computeFundedForMonth(
  month: string,
  sheetName: string,
): Map<string, number> {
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

  return computeFundedCardSpend(categories, trackedIds).fundedByAccount;
}

function createGroupReservedCell(sheetName: string, accountIds: string[]) {
  sheet.get().createDynamic(sheetName, CARD_GROUP_RESERVED, {
    initialValue: 0,
    dependencies: accountIds.map(reservedCellName),
    run: () => {
      const tracked = getTrackedCreditCardIds();
      return safeNumber(
        tracked.reduce((total, id) => {
          return (
            total +
            number(sheet.get().getCellValue(sheetName, reservedCellName(id)))
          );
        }, 0),
      );
    },
  });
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
      return computeFundedForMonth(month, sheetName).get(accountId) || 0;
    },
  });

  sheet.get().createDynamic(sheetName, reservedCellName(accountId), {
    initialValue: 0,
    dependencies: [
      fundedCellName(accountId),
      `${prevSheetName}!${reservedCellName(accountId)}`,
    ],
    run: (funded: unknown, prevReserved: unknown) =>
      safeNumber(number(funded) + number(prevReserved)),
  });
}

function addGroupDependency(sheetName: string, accountId: string) {
  const groupName = resolveName(sheetName, CARD_GROUP_RESERVED);
  if (!sheet.get().hasCell(groupName)) {
    createGroupReservedCell(sheetName, [accountId]);
    return;
  }
  sheet
    .get()
    .addDependencies(sheetName, CARD_GROUP_RESERVED, [
      reservedCellName(accountId),
    ]);
}

export function createBlankCardCells(sheetName: string, accountIds: string[]) {
  for (const accountId of accountIds) {
    sheet.get().createStatic(sheetName, reservedCellName(accountId), 0);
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
  for (const accountId of accountIds) {
    createAccountCells(accountId, sheetName, prevSheetName, month, expenseIds);
  }
}

function recomputeFunded(months: Iterable<string>, accountIds: string[]) {
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    for (const accountId of accountIds) {
      const name = resolveName(sheetName, fundedCellName(accountId));
      if (sheet.get().hasCell(name)) {
        sheet.get().recompute(name);
      }
    }
    const groupName = resolveName(sheetName, CARD_GROUP_RESERVED);
    if (sheet.get().hasCell(groupName)) {
      sheet.get().recompute(groupName);
    }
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
    sheet.get().createStatic(blankSheet, reservedCellName(accountId), 0);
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
      recomputeFunded(months, [
        newValue.id,
        ...(oldValue ? [oldValue.id] : []),
      ]);
    }
  }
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
  if (accountIds.length === 0) {
    return;
  }

  const deps = fundedDependencies([newValue.id]);
  for (const month of months) {
    const sheetName = monthUtils.sheetForMonth(month);
    for (const accountId of accountIds) {
      const cell = fundedCellName(accountId);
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
  for (const accountId of accountIds) {
    if (
      sheet.get().hasCell(resolveName(sheetName, reservedCellName(accountId)))
    ) {
      values.push(value(reservedCellName(accountId)));
      values.push(value(fundedCellName(accountId)));
    }
  }
  return values;
}
