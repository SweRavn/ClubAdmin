# 0065 — Member fees: plans, invoice runs, invoices paid through payment requests, the country packs' invoice rules

**Status:** Accepted (2026-12-12, P3.7).

**Context.** Clubs charge membership and training fees once or twice a
year, usually from a spreadsheet: a treasurer works out who pays what
(sibling discounts, part years, the children whose parents pay), writes
invoices by hand, matches bank giro payments against them and chases the
unpaid. P3.5 gave each club its own books (ADR 0063) and P3.6 let members
pay inside ClubAdmin (ADR 0064). P3.7 lets the treasurer describe the fees
once and have ClubAdmin raise, send, remind, credit and post the invoices.
The maintainer decided on 2026-12-11 that **how a club invoices is its own
choice**: the system has to fit different ways of working. The scope is
`docs/prompts/P3.7-member-fees.md`. ClubAdmin's own billing of clubs (ADR
0045) is the pattern; the two never share tables.

**Decision.**
1. **A fees module of its own** (`apps/api/src/modules/fees/`, migrations
   0072–0074; every table club-owned with RLS, history and `updated_at`;
   person IDs in `fees.references.ts`): `fee_settings` (the account paid
   into, terms, reminder fee and steps, the leaders' view), `fee_plans`,
   `fee_exemptions`, `fee_payers`, `fee_invoice_runs`,
   `fee_invoice_series` (the gapless number), `fee_invoices` (invoices and
   credit notes), `fee_invoice_lines`, `fee_invoice_payments` and
   `fee_invoice_reminders`. The `member_fees` entitlement (requires
   `payments`; always on with billing off) guards the club's endpoints;
   one's own invoices are always readable.
2. **A plan describes the fee; the club chooses how it invoices.** A plan
   has a kind (`membership`, `training`, `other`), whom it applies to
   (membership types and/or groups), the **period** it covers (the
   calendar year, the club's fiscal year, a season, the group's own season
   or set dates), **instalments** (whole, half-years, quarters, months:
   one line per instalment, each due on its own), the amount, the VAT code
   (the country pack's exempt code by default), the account, the due rule,
   a part-year rule (full, halved after a date, per started month), a
   sibling discount (a percentage from the second child of a paying
   family, training fees) and a family cap. **How invoices are put
   together** is chosen per run: one per payer with everything on it (the
   default), one per payer and fee kind, or one per person. The rules are
   applied by a pure fee engine (`fee-engine.ts`) in a fixed order and
   shown on each line. Exemptions ("free of charge" per person, plan and
   period) carry a reason only those who manage fees see; it is never on
   an invoice or in an export.
3. **Payers.** A child's fees go to one paying guardian: by default the
   first parent or legal guardian who acts for them (`act_on_behalf`);
   the guardians can choose another (`fee_payers`). A paying family is the
   payer and the people they pay for; the club does not define
   households. A child with nobody to pay is listed in the run's preview
   and left out.
4. **Runs: preview, then confirm.** A preview computes everything and
   writes nothing. Confirming writes the invoices in a few statements:
   numbers taken under the series' row lock (gapless per club, invoices
   and credit notes in one series), the country pack's reference from the
   number, and **one P3.6 payment request per invoice** (purpose
   `invoice`), so every payment method of ADR 0064 pays invoices too. A
   partial unique index on (plan, person, period; an instalment is its own period) makes a
   run idempotent: running it again adds only what is missing, which is
   how people who joined later are invoiced (with the part-year rule).
   Nothing is invoiced automatically when someone joins: the treasurer
   decides when invoices go out (P3.18's automations can run it).
5. **The country pack's invoicing rules** (`InvoicingRules` in
   `packages/country-packs`): the reference (**OCR** in Sweden: the
   number, a length digit and a Luhn check digit; **KID** in Norway:
   MOD10 or MOD11), the account kinds a club can be paid into and their
   checks (bank giro, plusgiro, IBAN, Norwegian account numbers), the
   default due days and reminder steps, the largest reminder fee (Sweden:
   60 kr under lagen om ersättning för inkassokostnader; Norway: 1/20 of
   the inkassosats) and the exempt VAT code. A pack without the rules
   cannot invoice (`fees_unavailable`). The invoice keeps the account and
   the club's details as they were when issued.
6. **Money in.** A provider payment through the invoice's request (the
   payments module calls the fees module's handler in its own
   transaction); a payment registered by hand (bank giro, transfer, cash;
   `club.fees.manage`); or a P3.6 refund, recorded as a negative payment.
   Part payments make an invoice `partly_paid`; it is `paid` when the
   payments cover the total, credits and any reminder fee; an overpayment
   shows as a negative balance. Importing bank files (BgMax, Nets OCR) is
   a later package.
7. **Mistakes are credited, never edited.** A credit note (the whole
   invoice or parts of lines, with a reason, MFA) takes the next number
   in the series and is posted in reverse. If anything was paid, the
   treasurer refunds the payment through P3.6. Keeping it as a credit for
   the next invoice is not built ([#31](https://github.com/SweRavn/ClubAdmin/issues/31)).
8. **Reminders by the club's rules.** A friendly notice some days before
   the due date (off by setting none), then the club's reminder steps
   (the pack's by default), each sent once per invoice with a new due
   date and its own PDF. A reminder fee is offered, off by default,
   charged at most once per invoice, only when the club's terms state it,
   and capped by the pack; it is part of the balance and posted as its
   own income. No interest, never debt collection. A guardian is
   reminded, never a child. The daily job marks unpaid invoices past their
   due date overdue once and publishes `invoice.overdue`.
9. **Documents and notices.** The worker renders each invoice, credit note
   and reminder as a PDF once, from the invoice's own rows, in the payer's
   language, with protected people's names and a protected payer's
   address left out, and stores it; the API hands out a short-lived link.
   The email goes to the payer's account address with a link to
   "Avgifter och betalningar"; the notification types `fee.invoice`,
   `fee.credit_note` and `fee.reminder` are mandatory email in the account
   category; `fee.due_soon` is in the membership category. Push and in-app
   notices carry no amounts or names. Receipts of P3.6 have no PDF yet
   ([#32](https://github.com/SweRavn/ClubAdmin/issues/32)).
10. **Posting** (ADR 0063, series C beside B for payments). Accrual: a run
    posts receivables against each fee's income account and VAT code,
    with the group as cost centre; payments post bank against receivables;
    credit notes the reverse; a reminder fee its own income line. Cash
    method: nothing until the payment, which posts bank against the fees'
    income. Without books, or in another currency than the books', nothing
    is posted and nothing fails; the CSV export for such clubs is not
    built ([#30](https://github.com/SweRavn/ClubAdmin/issues/30)).
11. **Who sees what.** `club.fees.read` (treasurer, club manager,
    registrar) sees the club's invoices, the summary and the member
    register's "Betald" mark (the membership fee whose period covers
    today: paid, open or overdue; membership status is never changed by
    it); `club.fees.manage` (treasurer) changes plans and settings, runs,
    reminds, registers payments and credits, with MFA for credits and for
    changing a plan that has invoices. `group.fees.read` (head coach, team
    manager) sees paid or not per participant, never amounts, only when
    the club has turned the leaders' view on (`fee_settings.leader_view`,
    off by default). Payers, the people on an invoice and guardians who
    act for them see it in "Avgifter och betalningar" (web and app), where
    the member's invoices, event fees and receipts are on one page; an
    invoice's own payment request is shown as the invoice.
12. **Owed money blocks leaving and erasure.** An invoice a person pays
    that is open or partly paid is an outstanding obligation (ADR 0041):
    the fees module adds its provider to the privacy module's list when it
    starts; `app.open_fee_invoice_count` counts them for the caller, the
    wards they act for or inside the club's own context. A count and
    "ask the treasurer", never amounts.
13. **Retention and erasure.** Invoices, credit notes, lines, payments and
    reminders with their PDFs are accounting records: kept on erasure
    (art. 17(3)(b)) and deleted by `fees:retention` seven years after the
    end of the calendar year they were settled in; open invoices are never
    deleted. They are in the person's data export.

**Consequences.**
- Every payment method P3.6 gains (cards, Vipps) pays invoices without
  changes here; bank file imports only add a source of payments.
- Runs are computed and written in the API request. Large clubs (the load
  scenario's 10 000 members) need runs computed in the worker in batches
  ([#29](https://github.com/SweRavn/ClubAdmin/issues/29)).
- The demo's sibling discount is not visible: the only seeded sibling
  pair in different groups plays in another club (Oskar in IKN), so the
  rule is covered by the engine's and the API's tests instead
  (`docs/seed-data.md`).
- `invoice.overdue` is the event P3.18's automations react to.

**Alternatives considered.**
- *Reusing the platform's billing tables* (ADR 0045): they describe
  ClubAdmin charging clubs, with the platform as seller; sharing them would
  mix two sellers' number series and VAT. Only the pattern and the PDF and
  reference helpers are shared.
- *Invoicing automatically when someone joins*: a treasurer would lose
  control over when invoices go out; a re-run does the same on demand.
- *Adding event fees to invoices*: decided against (2026-12-11); they stay
  their own payment requests, shown on the same page.

## Amendment (P3.8, ADR 0068, 2026-12-12)

- Decision 10 is now built: invoices, credit notes and payments under the
  cash method post each income line with the cost centre of the line's
  group, created on first use by `AccountingService.costCentreForGroupInTx`
  (ADR 0063 amendment); until P3.8 `fees.service.ts` set none
  ([#35](https://github.com/SweRavn/ClubAdmin/issues/35), closed).
- `FeesService.payerFactsInTx` gives the team cash desks' contributions
  who pays for a person (the chosen payer, the guardians who act for them,
  the birth date), so a contribution goes to the same payer as the fees.

## Amendment (P3.9, 2026-12-24): payers' credits (#31)

Migration 0113, `fee_payer_credits`: a ledger per payer and club.

- **Kept:** what is paid above an invoice's balance is kept for the payer
  unless the treasurer says otherwise. Crediting an invoice already paid
  asks the treasurer; paying back is preselected.
- **Used:** a run deducts the payer's credits from the new invoices, the
  oldest first, never more than an invoice's total. The preview shows it.
  `spendCredits` (`fee-credits.ts`) computes it apart from the run, so a run
  in the worker (P3.10) can call the same function.
- **A credit is a payment, not a line.** The prompt suggested a negative
  invoice line. Instead the invoice keeps its full total and gets a payment
  of the source `credit`: VAT, income and the family's fee stay what they
  are, and `balance = total − credited − paid` holds without a special case.
  The PDF shows the deduction and what is left to pay. An invoice wholly
  covered is paid at once, without a payment request, and has its own notice.
- **Paid back** by the treasurer (second factor), marked once with its date.
  A provider refund of an overpaid invoice takes back the kept credit first,
  and is refused if the credit has been spent.
- In the books a credit is a liability (`payer_credits`) until used or
  paid back. Retention never deletes an invoice with a credit left.

## Amendment (P3.10 part B, 2026-12-25): runs in a job, and the CSV

Closes [#29](https://github.com/SweRavn/Laganda/issues/29) and
[#30](https://github.com/SweRavn/Laganda/issues/30). Migration 0122.

- **A run is a row from the start.** `POST …/invoice-runs/previews` stores
  what was asked for and answers 202; the job `fees:run` (in the API
  process, which has the domain services) computes the invoices into
  `fee_run_drafts`: `previewing`, `previewed`. `POST …/{runId}/confirmation`
  sends them: `confirming`, `confirmed`. Unsent runs and their drafts are
  deleted after seven days; a club has at most ten open.
- **What was shown is what is sent.** Before the first invoice is written
  everything is computed again and compared with a checksum of the preview.
  If a member, a fee or a credit changed meanwhile, nothing is sent: the run
  goes back to `previewed` with new drafts and says so.
- **Batches of 500 payers, each in one transaction**: numbers, invoices,
  payment requests, spent credits, postings, and the deletion of the drafts
  they came from. What is left of the drafts is what remains to be done, so a
  batch tried again, or two workers at once, writes nothing twice, spends a
  credit once and forgets nobody. A run that breaks goes on where it stopped,
  by itself (`fees:runs`, every minute) or with "Fortsätt där det stannade".
- **The older endpoint stays** (`/api/v1` only grows): `POST …/invoice-runs`
  computes and sends in the request as before, marked deprecated. The web
  uses the job for every club, small or large.
- **CSV** (`GET …/fees/export`, `club.fees.read`): invoices or payments of at
  most two years, people by ID, no names, addresses or identity numbers.
  Cells a spreadsheet would read as a formula are neutralised, and each
  export is an audit event.
- The page follows a run by asking for it every other second while the
  server works on it. The realtime channel was not used: a run takes seconds
  and one person watches it.
