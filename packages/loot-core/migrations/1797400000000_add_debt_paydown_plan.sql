BEGIN TRANSACTION;

ALTER TABLE debt_account_meta ADD COLUMN plan_monthly_extra INTEGER DEFAULT NULL;
ALTER TABLE debt_account_meta ADD COLUMN plan_target_month INTEGER DEFAULT NULL;

COMMIT;
