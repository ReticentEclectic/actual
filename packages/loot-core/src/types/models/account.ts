import type { AccountGroupEntity } from './account-group';
import type { BankSyncProviders } from './bank-sync';

export type AccountEntity = {
  id: string;
  name: string;
  offbudget: 0 | 1;
  closed: 0 | 1;
  // Local create/edit stores one of: checking, savings, credit,
  // investment, mortgage, debt, other. Empty is allowed on older
  // accounts until the user sets a type. Credit card tracking only
  // applies when this is 'credit'.
  type?: string | null;
  // 1 when the user turned on optional credit card tracking for this
  // on-budget credit card. Off-budget accounts and non-cards stay 0.
  // Missing on older payloads is treated as off.
  debt_tracking?: 0 | 1;
  sort_order: number;
  last_reconciled: string | null;
  tombstone: 0 | 1;
  account_group_id: AccountGroupEntity['id'] | null;

  // Sync fields
  account_id: string | null;
  bank: string | null;
  bankName: string | null;
  bankId: string | null;
  mask: string | null; // end of bank account number
  official_name: string | null;
  balance_current: number | null;
  balance_available: number | null;
  balance_limit: number | null;
  account_sync_source: AccountSyncSource | null;
  last_sync: string | null;
  bank_sync_status: BankSyncStatus | null;
};

export type AccountSyncSource = BankSyncProviders;

export type BankSyncStatus =
  | 'ok'
  | 'pending'
  | 'sync-requested'
  | 'failed'
  | 'reauth-required'
  | 'attention-required'
  | 'rate-limit-exceeded'
  | 'timed-out'
  | 'server-down'
  | 'account-missing'
  | 'not-configured';
