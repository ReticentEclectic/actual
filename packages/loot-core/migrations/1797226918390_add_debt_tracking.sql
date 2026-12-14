BEGIN TRANSACTION;

ALTER TABLE accounts ADD COLUMN debt_tracking INTEGER DEFAULT 0;
ALTER TABLE accounts ADD COLUMN tracked_debt INTEGER DEFAULT 0;
ALTER TABLE accounts ADD COLUMN debt_seed_amount INTEGER DEFAULT NULL;
ALTER TABLE accounts ADD COLUMN debt_seed_month INTEGER DEFAULT NULL;

ALTER TABLE transactions ADD COLUMN is_debt_payment INTEGER DEFAULT 0;

CREATE TABLE debt_history (
  id TEXT PRIMARY KEY,
  account TEXT,
  month INTEGER,
  amount INTEGER DEFAULT 0
);

CREATE TABLE debt_budgets (
  id TEXT PRIMARY KEY,
  month INTEGER,
  account TEXT,
  amount INTEGER DEFAULT 0
);

CREATE TABLE debt_account_meta (
  id TEXT PRIMARY KEY,
  minimum_payment INTEGER DEFAULT NULL,
  minimum_payment_month INTEGER DEFAULT NULL,
  tombstone INTEGER DEFAULT 0
);

COMMIT;
