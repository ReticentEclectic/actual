import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { DebtHistoryEntity } from '@actual-app/core/types/models';
import type { Locale } from 'date-fns';

import type { useSpreadsheet } from '#hooks/useSpreadsheet';
import { aqlQuery } from '#queries/aqlQuery';

export type DebtHistoryGraphPoint = {
  /** `YYYY-MM` month key */
  date: string;
  /** Display label, e.g. "Jan 2024" */
  label: string;
  /** Total tracked debt in cents at end of month */
  amount: number;
};

export type DebtHistoryData = {
  graphData: DebtHistoryGraphPoint[];
  currentDebt: number;
  startDebt: number;
  change: number;
};

export type DebtHistoryRow = Pick<
  DebtHistoryEntity,
  'account' | 'month' | 'amount'
>;

/**
 * Build a monthly series from `debt_history` snapshots.
 *
 * For each month in `[start, end]`, total debt is the sum across accounts of
 * each account's latest known snapshot on or before that month (forward-fill).
 * Accounts with no snapshot yet contribute 0.
 */
export function buildDebtHistorySeries({
  rows,
  start,
  end,
  accountIds,
  locale,
}: {
  rows: DebtHistoryRow[];
  start: string;
  end: string;
  accountIds?: string[];
  locale?: Locale;
}): DebtHistoryData {
  const accountFilter =
    accountIds && accountIds.length > 0 ? new Set(accountIds) : null;

  const byAccount = new Map<string, Array<{ month: number; amount: number }>>();
  for (const row of rows) {
    if (accountFilter && !accountFilter.has(row.account)) {
      continue;
    }
    const list = byAccount.get(row.account) ?? [];
    list.push({ month: row.month, amount: row.amount });
    byAccount.set(row.account, list);
  }

  for (const list of byAccount.values()) {
    list.sort((a, b) => a.month - b.month);
  }

  const months = monthUtils.rangeInclusive(start, end);
  const graphData: DebtHistoryGraphPoint[] = [];

  for (const month of months) {
    const dbMonth = parseInt(month.replace('-', ''), 10);
    let total = 0;

    for (const snapshots of byAccount.values()) {
      let amount = 0;
      for (const snap of snapshots) {
        if (snap.month > dbMonth) {
          break;
        }
        amount = snap.amount;
      }
      total += amount;
    }

    graphData.push({
      date: month,
      label: monthUtils.format(month, 'MMM yyyy', locale),
      amount: total,
    });
  }

  const startDebt = graphData[0]?.amount ?? 0;
  const currentDebt = graphData[graphData.length - 1]?.amount ?? 0;

  return {
    graphData,
    currentDebt,
    startDebt,
    change: startDebt - currentDebt,
  };
}

export function createDebtHistorySpreadsheet({
  start,
  end,
  accountIds,
  locale,
}: {
  start: string;
  end: string;
  accountIds?: string[];
  locale?: Locale;
}) {
  return async (
    _spreadsheet: ReturnType<typeof useSpreadsheet>,
    setData: (data: DebtHistoryData) => void,
  ) => {
    const result = await aqlQuery(q('debt_history').select('*'));
    const rows = (result?.data ?? []) as DebtHistoryRow[];

    const startMonth = monthUtils.isValidYearMonth(start)
      ? start
      : monthUtils.monthFromDate(start);
    const endMonth = monthUtils.isValidYearMonth(end)
      ? end
      : monthUtils.monthFromDate(end);

    setData(
      buildDebtHistorySeries({
        rows,
        start: startMonth,
        end: endMonth,
        accountIds,
        locale,
      }),
    );
  };
}
