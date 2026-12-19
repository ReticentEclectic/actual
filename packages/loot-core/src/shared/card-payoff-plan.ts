import * as monthUtils from './months';

export type PayoffPlanResult =
  | { status: 'invalid' }
  | { status: 'past'; targetMonth: string }
  | {
      status: 'ready';
      targetMonth: string;
      monthsLeft: number;
      monthlyPayment: number;
    };

export function amountOwedFromBalance(balance: number): number {
  return Math.max(0, -balance);
}

export function dbMonthToYearMonth(month: number): string {
  const yyyy = Math.floor(month / 100);
  const mm = String(month % 100).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

/**
 * Monthly payment to bring the amount owed to 0 by the end of the target
 * budget month. Months left includes the current month. Zero interest.
 * Rounds up to cents. A past target month does not invent a payment.
 */
export function computePayoffPlan({
  amountOwed,
  targetMonth,
  currentMonth,
}: {
  amountOwed: number;
  targetMonth: string;
  currentMonth: string;
}): PayoffPlanResult {
  if (
    !monthUtils.isValidYearMonth(targetMonth) ||
    !monthUtils.isValidYearMonth(currentMonth)
  ) {
    return { status: 'invalid' };
  }

  const monthsUntilTarget = monthUtils.differenceInCalendarMonths(
    targetMonth,
    currentMonth,
  );
  if (monthsUntilTarget < 0) {
    return { status: 'past', targetMonth };
  }

  const monthsLeft = monthsUntilTarget + 1;
  const owed = Math.max(0, amountOwed);
  const monthlyPayment = owed === 0 ? 0 : Math.ceil(owed / monthsLeft);

  return {
    status: 'ready',
    targetMonth,
    monthsLeft,
    monthlyPayment,
  };
}
