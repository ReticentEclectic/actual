BEGIN TRANSACTION;

UPDATE card_account_meta
   SET minimum_payment = NULL,
       minimum_payment_month = NULL;

COMMIT;
