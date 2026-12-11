-- SPDX-License-Identifier: AGPL-3.0-only
-- P3.7 part B (ADR 0065): the invoice PDF, reminders and notices.
-- - Invoices and credit notes get their stored PDF (the worker renders it
--   once from the invoice's own rows; the API hands out a short-lived link).
-- - Reminders: the club's steps (days after the due date; the country
--   pack's by default), each sent once per invoice with its own PDF and a
--   new last day to pay. A reminder fee is charged at most once per
--   invoice, only when the club's terms state it, and is part of what is
--   left to pay (reminder_fee_minor, booked as its own income line).
-- - A friendly notice some days before the due date (off with null) and
--   the overdue mark, each once per invoice (the daily job).

ALTER TABLE public.fee_settings
  ADD COLUMN reminder_days smallint[] CONSTRAINT fee_settings_reminder_days
    CHECK (cardinality(reminder_days) BETWEEN 1 AND 3 AND 1 <= ALL (reminder_days)
      AND 120 >= ALL (reminder_days)),
  ADD COLUMN due_notice_days smallint DEFAULT 3 CONSTRAINT fee_settings_due_notice_days
    CHECK (due_notice_days BETWEEN 1 AND 30);
--> statement-breakpoint

ALTER TABLE public.fee_invoices
  ADD COLUMN pdf_object_key text CONSTRAINT fee_invoices_pdf_object_key
    CHECK (char_length(pdf_object_key) BETWEEN 1 AND 300),
  ADD COLUMN pdf_sha256 text CONSTRAINT fee_invoices_pdf_sha256 CHECK (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  -- A charged reminder fee still owed (part of what is left to pay).
  ADD COLUMN reminder_fee_minor integer DEFAULT 0 NOT NULL CONSTRAINT fee_invoices_reminder_fee
    CHECK (reminder_fee_minor >= 0),
  -- The last reminder step sent.
  ADD COLUMN reminder_step smallint DEFAULT 0 NOT NULL CONSTRAINT fee_invoices_reminder_step
    CHECK (reminder_step BETWEEN 0 AND 3),
  ADD COLUMN due_notice_sent_at timestamptz,
  ADD COLUMN overdue_at timestamptz;
--> statement-breakpoint

-- The daily job across clubs: unpaid invoices not yet marked overdue, by due
-- date; system jobs find the clubs with work (then act club by club).
CREATE INDEX fee_invoices_pending_due_idx ON public.fee_invoices (due_date)
  WHERE kind = 'invoice' AND status IN ('open', 'partly_paid') AND overdue_at IS NULL;
CREATE POLICY system_read ON public.fee_invoices FOR SELECT USING (app.is_system());
--> statement-breakpoint

CREATE TABLE public.fee_invoice_reminders (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  invoice_id uuid NOT NULL,
  step smallint NOT NULL CONSTRAINT fee_invoice_reminders_step CHECK (step BETWEEN 1 AND 3),
  sent_on date NOT NULL,
  -- The new last day to pay.
  due_date date NOT NULL,
  -- What was left to pay of the invoice's lines when reminded (no fee).
  balance_minor bigint NOT NULL CONSTRAINT fee_invoice_reminders_balance CHECK (balance_minor > 0),
  -- The reminder fee charged with this reminder (at most once per invoice).
  fee_minor integer NOT NULL DEFAULT 0 CONSTRAINT fee_invoice_reminders_fee CHECK (fee_minor >= 0),
  voucher_id uuid,
  by_person_id uuid REFERENCES public.people(id),
  pdf_object_key text CONSTRAINT fee_invoice_reminders_pdf_object_key
    CHECK (char_length(pdf_object_key) BETWEEN 1 AND 300),
  pdf_sha256 text CONSTRAINT fee_invoice_reminders_pdf_sha256 CHECK (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoice_reminders_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_invoice_reminders_step_unique UNIQUE (invoice_id, step),
  CONSTRAINT fee_invoice_reminders_invoice_fk FOREIGN KEY (club_id, invoice_id)
    REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_invoice_reminders_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT fee_invoice_reminders_due CHECK (due_date >= sent_on)
);
CREATE INDEX fee_invoice_reminders_voucher_idx ON public.fee_invoice_reminders (voucher_id)
  WHERE voucher_id IS NOT NULL;
CREATE INDEX fee_invoice_reminders_by_idx ON public.fee_invoice_reminders (by_person_id)
  WHERE by_person_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.fee_invoice_reminders'),
  app.enable_updated_at('public.fee_invoice_reminders'),
  history.enable_history('public.fee_invoice_reminders');
--> statement-breakpoint

GRANT SELECT, DELETE ON public.fee_invoice_reminders TO clubadmin_retention;
