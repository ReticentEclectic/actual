BEGIN TRANSACTION;

-- Payment Available ledger: Funded (auto from category spend on a
-- debt-tracked card) is distinct from Planned (`amount`, user/plan
-- assigns from To Budget). Funded must not participate in total-budgeted.
ALTER TABLE debt_budgets ADD COLUMN funded_amount INTEGER DEFAULT 0;

COMMIT;
