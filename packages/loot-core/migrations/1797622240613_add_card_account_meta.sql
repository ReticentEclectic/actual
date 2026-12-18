BEGIN TRANSACTION;

CREATE TABLE IF NOT EXISTS card_account_meta (
  id TEXT PRIMARY KEY,
  minimum_payment INTEGER DEFAULT NULL,
  minimum_payment_month INTEGER DEFAULT NULL,
  plan_monthly_extra INTEGER DEFAULT NULL,
  plan_target_month INTEGER DEFAULT NULL,
  tombstone INTEGER DEFAULT 0
);

COMMIT;
