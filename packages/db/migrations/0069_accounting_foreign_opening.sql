-- P3.5 part B: an opening balance in another currency keeps its original
-- amount (the account is kept in that currency), so a later revaluation at
-- the year-end rate starts from the foreign balance carried over.
ALTER TABLE public.accounting_opening_balances
  ADD COLUMN original_amount_minor bigint,
  ADD COLUMN original_currency text
    CONSTRAINT accounting_opening_balances_currency CHECK (original_currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT accounting_opening_balances_foreign
    CHECK ((original_currency IS NULL) = (original_amount_minor IS NULL));
