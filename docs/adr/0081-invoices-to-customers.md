# 0081 — Invoices to customers: companies and others outside the club

**Status:** Accepted (2026-12-24; not built). Amends ADR 0065. Needed by P3.12
(sponsors) and P3.15 (outside renters); whichever starts first builds it.

**Context.** The roadmap says that a sponsor and a renter are invoiced
"through P3.7". The code cannot: `fee_invoices.payer_person_id` and
`fee_invoice_lines.person_id` are required, and invoices are created only by
a run over fee plans. A company is not a person in Laganda and must not
become one: people are global, have visibility rules and are matched and
merged.

**Decision.**

1. **Customers** (`fee_customers`, club-owned, in the fees module): a name, a
   kind (`organisation` or `private`), organisation number (checked by the
   country pack), address, invoice email, a contact and a language. A
   customer is never linked to a person and never shared between clubs. A
   member who rents the hall is invoiced as the person they are.
2. **One invoice, one payer.** `payer_person_id` becomes nullable beside a new
   `customer_id`; exactly one is set. A customer's lines have no person. The
   number series, references (OCR, KID), PDFs, credit notes, reminders,
   posting and retention are the same.
3. **`FeesService.issueInTx(tx, ...)`** issues an invoice from given lines
   (text, amount, VAT code, account, group for the cost centre, and the
   source it pays for). A unique index on the source makes sure that a booking
   or an instalment is invoiced once until it is credited. Other modules
   prepare lines; only `club.fees.manage` issues.
4. **Accounts and VAT.** A line names an account of the club's chart; without
   one it is posted as `other_income`. The packs suggest accounts (SE 3210
   and 3510, NO 3200 and 3600). The VAT code is chosen by the treasurer, with
   the account's own as the suggestion: whether a club accounts for VAT on
   sponsoring or rent depends on facts Laganda does not know.
5. **Sent by email with the PDF attached,** as the service's own invoices
   (`apps/worker/src/billing.ts`), to the customer's invoice email.
6. **Paid by bank transfer** with the reference, registered as today. Payment
   requests need a person (`payment_requests.person_id`) and stay that way;
   Swish or card for customers is left out.
7. **Personal data.** A private customer's and a contact's details are
   personal data: read with `club.fees.read` (and by those who manage the
   sponsor or booking), never logged, deleted when nothing refers to them,
   kept with the invoice for as long as the books are.

**Consequences.** Every place that reads a payer (lists, PDF, reminders,
`summary`, exports) handles a customer. Removing NOT NULL is safe on a live
database, but the previous version cannot read a customer's invoice, so the
new code is deployed before the first one is issued. The package must be
merged with P3.9, which changes the same module (credits, negative lines).

**Alternatives considered.** _The service's own billing tables:_ rejected for
the same reason as in ADR 0065. _A separate invoice table for customers:_ two
number series and two of everything. _A company as a person:_ see above.
