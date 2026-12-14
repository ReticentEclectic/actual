import type { AccountEntity } from './account';

/** Monthly end-of-month (or last-known-in-month) tracked debt snapshot. */
export type DebtHistoryEntity = {
  id: string;
  account: AccountEntity['id'];
  month: number;
  amount: number;
};

/** Budgeted debt payment intent for an account in a month (Debt Owed). */
export type DebtBudgetEntity = {
  id: string;
  month: number;
  account: AccountEntity['id'];
  amount: number;
};

/** Per-account debt metadata (minimum payment, etc.). */
export type DebtAccountMetaEntity = {
  id: AccountEntity['id'];
  minimum_payment: number | null;
  minimum_payment_month: number | null;
  tombstone?: 0 | 1;
};
