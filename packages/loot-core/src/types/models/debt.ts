import type { AccountEntity } from './account';
import type { CategoryEntity } from './category';

/** Monthly end-of-month (or last-known-in-month) tracked debt snapshot. */
export type DebtHistoryEntity = {
  id: string;
  account: AccountEntity['id'];
  month: number;
  amount: number;
};

/**
 * Per-card payment Available ledger for a month.
 *
 * - `amount` (Planned): budget-screen assigns from To Budget (extra
 *   principal / paydown). Account view does not budget these dollars.
 * - `funded_amount` (Funded): auto-moved from category Available on funded
 *   debt-tracked spend; To Budget net-neutral.
 * Payment Available = amount + funded_amount − debt payments (Funded first).
 * Legacy Debt Owed UI still reads/writes `amount` during soft-deprecation.
 */
export type DebtBudgetEntity = {
  id: string;
  month: number;
  account: AccountEntity['id'];
  amount: number;
  funded_amount?: number;
  /** Cumulative later-cycle refund release applied to Planned (cents). */
  refund_release?: number;
};

/** Per-account debt metadata (minimum payment + paydown plan). */
export type DebtAccountMetaEntity = {
  id: AccountEntity['id'];
  minimum_payment: number | null;
  minimum_payment_month: number | null;
  /** Monthly extra principal target for the paydown plan (cents). */
  plan_monthly_extra?: number | null;
  /** Target payoff month as YYYYMM. */
  plan_target_month?: number | null;
  tombstone?: 0 | 1;
};

/** Who/what initiated a `debt/seed` write (audit + importer reuse). */
export type DebtSeedSource =
  | 'toggle-case-a'
  | 'toggle-case-b'
  | 'opening-balance'
  | 'ynab-import'
  | 'manual';

export type DebtSeedMode = 'replace' | 'add';

/** Arguments for the shared `debt/seed` handler. */
export type SeedTrackedDebtArgs = {
  accountId: AccountEntity['id'];
  /** Integer cents of debt to seed (positive = owed). */
  amount: number;
  /** `YYYY-MM` month the seed applies as of. */
  asOfMonth: string;
  mode: DebtSeedMode;
  source: DebtSeedSource;
};

export type SeedTrackedDebtResult = {
  trackedDebt: number;
  debtSeedAmount: number;
  debtSeedMonth: number;
  source: DebtSeedSource;
};

export type EnableDebtTrackingFromHistoryArgs = {
  accountId: AccountEntity['id'];
  /**
   * When true (default), historical inbound transfers are treated as
   * debt payments for replay and flagged `is_debt_payment` so live
   * settle stays consistent.
   */
  treatInboundTransfersAsPayments?: boolean;
};

export type EnableDebtTrackingFromHistoryResult = {
  trackedDebt: number;
  seedMonth: string | null;
  /** Positive cents of owed balance not explained by replay. */
  unexplainedBalance: number;
  openingBalanceAmount: number;
};

export type EnableDebtTrackingFromCategoryArgs = {
  accountId: AccountEntity['id'];
  categoryId: CategoryEntity['id'];
  /** Month whose category leftover supplies the seed (default: current). */
  month?: string;
};

export type SeedDebtFromOpeningBalanceArgs = {
  accountId: AccountEntity['id'];
  /**
   * Explicit seed in cents. Defaults to `max(0, -balance)` (full owed
   * balance), which covers unexplained opening-balance debt.
   */
  amount?: number;
  asOfMonth?: string;
  mode?: DebtSeedMode;
};

export type SetDebtMinimumPaymentArgs = {
  accountId: AccountEntity['id'];
  /** Integer cents, or null to clear. */
  minimumPayment: number | null;
  /** Statement month as `YYYY-MM` (defaults to current). */
  month?: string;
};

export type SetDebtPaydownPlanArgs = {
  accountId: AccountEntity['id'];
  /** Monthly extra principal in cents, or null to clear. */
  monthlyExtra: number | null;
  /** Target payoff month as `YYYY-MM`, or null to clear. */
  targetMonth: string | null;
};

export type DisableDebtTrackingArgs = {
  accountId: AccountEntity['id'];
};

export type GetDebtHistoryArgs = {
  accountId: AccountEntity['id'];
  month?: string | number;
};

export type GetDebtAccountMetaArgs = {
  accountId: AccountEntity['id'];
};
