/**
 * Clamp helpers and monthly `debt_history` snapshotting for the
 * first-class `tracked_debt` primitive.
 *
 * Invariant: tracked debt is never negative and never exceeds the
 * account's owed balance (`max(0, -balance)`). Writers must apply this
 * clamp on every update so synced clients stay consistent.
 *
 * History: on any `tracked_debt` mutation, upsert a synced
 * `debt_history` row for that month (id = `{YYYYMM}-{accountId}`).
 */

import * as db from '#server/db';
import { batchMessages } from '#server/sync';
import * as monthUtils from '#shared/months';
import type { AccountEntity } from '#types/models';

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
