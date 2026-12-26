# 0063 — Bookkeeping: chart of accounts, currencies, locking and attestation

**Status:** Accepted (2026-12-05, P3.5).

**Context.** Clubs keep their books in spreadsheets or in a separate
accounting program, and money that ClubAdmin later handles (payments,
fees, the team cash desk, paid claims, P3.6–P3.10) would otherwise be
typed in twice. Associations that run a business must keep books by law
(Sweden: Bokföringslagen 1999:1078; Norway: bokføringsloven 2004); the
others should. The books are the club's, not the platform's: ClubAdmin's
own charging of clubs (the `billing` schema, ADR 0045) never shares a
table with them. The maintainer decided the scope on 2026-12-04
(`docs/prompts/P3.5-bookkeeping.md`, decisions 1–17); the numbers below
follow the prompt's, which the code cites as "ADR 0063 decision N".

**Decision.**
1. **Complete double-entry bookkeeping**, a module of its own
   (`apps/api/src/modules/accounting/`, tables `accounting_*` in `public`,
   all club-owned with RLS, history and `updated_at`). Other modules post
   to it; they never write its tables.
2. **The chart is the club's**, started from its country pack's template
   or imported (SIE `#KONTO`, CSV). BAS and NS 4102 are licensed and may
   not be redistributed, so each pack ships **our own sports-club chart**
   following their class and numbering structure with our own selection
   and names (`docs/licensing.md`). Accounts may be added, renamed,
   deactivated and, while unused, deleted; every change is in the record
   history.
3. **Currencies.** The book currency is chosen per fiscal year (the
   pack's list: SEK or EUR in Sweden, NOK in Norway) and is fixed once the
   year has a posted voucher. A line in another currency keeps the
   original amount, currency, rate, rate date and source (`riksbank` or
   `manual`) next to the booked amount. Rates come from the **Riksbank's
   SWEA API** (the series `SEK<currency>PMI`, SEK per **one** unit,
   checked against the live API), the latest banking day on or before the date, cached in
   the global `exchange_rates` table; cross rates go through SEK. The
   fetch happens outside the transaction with a 5 s timeout; a failure
   asks for a manual rate. Accounts kept in a foreign currency are
   **revalued** at the closing rate by a draft voucher before the year
   end (one per year; refused when an opening foreign balance is
   unknown). A **change of book currency** between years converts the
   opening balances at the closing rate given when the year is closed.
   `RIKSBANK_API_KEY` is optional.
4. **In the first package:** the core, SIE 4, VAT and dimensions.
5. **Fiscal years**, calendar or broken, 6–18 months, each with its
   currency, method (cash or accrual) and status `open | closed |
   adopted`. Months are locked with `locked_through`; unlocking needs
   `club.accounting.close`, MFA and is audited.
6. **Vouchers**: series per year with gapless numbers taken under a row
   lock when posted; drafts may change, posted vouchers never (triggers
   refuse it, and posting needs a balanced voucher); corrections are new
   reversing vouchers. The counterpart is a person (through the
   presenter) or a name. **Receipts are documents** (ADR 0049) in one of
   the club's folders, attached by ID; the voucher form uploads through
   the documents module (virus scan, retention) and the treasurer picks
   the folder. A club without a folder is told to create one first; the
   seed gives SVK a "Bokföring" folder for the treasurer, the auditor and
   the chair.
7. **Automatic posting** through `AccountingService.post(tx, input)` in
   the caller's transaction: a source posts once, accounts come from the
   club's posting rules (a role per business event) or a number, a locked
   date posts on the first open date, and it is a no-op when bookkeeping
   is off.
8. **Year-end closing**: the result to equity by a closing voucher,
   status `closed`, and the next year's **opening balances** written to
   `accounting_opening_balances` (not vouchers: SIE `#IB` and the
   reports read them directly), checked to balance.
9. **Reports** (journal, general ledger, trial balance, income
   statement, balance sheet, VAT) with periods and dimension filters, with
   the comparison year where it applies. *Deviation from the prompt:* CSV
   comes from **one export endpoint** (`GET …/reports/export?report=…`,
   all rows, paged internally) instead of `Accept: text/csv` on every
   report endpoint, so the JSON endpoints keep their keyset pagination and
   their request budgets, and the export has its own (longer) one.
10. **VAT**: codes and the return's boxes from the country pack, a
    default code per account, the split on the line, the report per
    period and the settlement voucher. Off by default; filing stays manual.
11. **SIE 4** export (type 4E, PC8, `#KONTO`, `#KTYP`, `#SRU`,
    `#DIM`/`#OBJEKT`, `#IB`, `#UB`, `#RES`, `#VER`/`#TRANS`) and strict
    import with a dry run. Limits: files up to 700 kB; opening balances and
    vouchers only when the file's current year (`#RAR 0`) and currency
    match the year's; the year must be empty of vouchers to import
    vouchers (`sie_year_not_empty`); objects only of dimensions 1 (cost
    centre) and 6 (project), others are reported and skipped
    (`sie_dimension_ignored`); `#RTRANS`/`#BTRANS` are read as the
    standard's correction pairs; opening balances only on balance-sheet
    accounts and only when they balance; characters PC8 lacks (ø, €)
    become "?" on export, so a Norwegian club exports SIE for Swedish
    partners only. At most 100 issues are listed.
12. **Retention** follows the country pack (Sweden seven years after the
    calendar year in which the fiscal year ended, Norway five years after
    the fiscal year). Erasing a person keeps the books (GDPR art.
    17(3)(b)): the module declares its person columns in
    `accounting.references.ts`, so merges cover them. The deleting job
    `accounting:retention` notifies, then deletes the whole year (amendment
    of 2026-12-13, [#28](https://github.com/SweRavn/ClubAdmin/issues/28)).
13. **Entitlement** `accounting` with billing on; always on with billing
    off.
14. **Web only** for keeping the books.
15. **The lock rule** is a country-pack default the club can change:
    `adoption` (SE, NO: the year is locked when the adopting body's
    decision is recorded; FI and DK packs will use it too) or `closing`.
    The adoption records the body (`annual_meeting`,
    `extraordinary_meeting`, `board`), the date (after the year end), the
    meeting and its decision, the minutes and the auditors' report
    (optional) and discharge. Before adoption the treasurer alone may
    reopen a closed year (MFA, audited).
16. **Reopening a locked year** needs a multi-signature request: a holder
    of `club.accounting.close` asks with a reason (at least 10 characters)
    and names the signers; the requester's own approval counts as one.
    Each signer signs with a second factor and a login of the last 10
    minutes (ADR 0049's `simple`/`in_app`, the SHA-256 of the request).
    The year reopens on the signature that reaches the club's number
    (default 3, at least 2) when, if required, one signer is an auditor.
    Any refusal ends the request; `accounting:expire_reopenings` ends it
    after 30 days; the requester may withdraw it. Reopening reverses the
    closing voucher, **clears the next year's opening balances** until the
    year is closed again (they are not vouchers, decision 8, so there is
    nothing to reverse) and marks the adoption superseded. Only the latest
    closed year reopens. *Additions to the prompt:*
    - **`club.accounting.audit`** marks the auditor (the Revisor template
      role holds it). Whether a signer "is an auditor" is decided by this
      permission, not a role name (ADR 0046).
    - **`GET …/accounting/reopening-signers`** (`club.accounting.close`)
      lists who may sign, with the role they sign as, and the club's
      rule, for the request form.
    - Signers see their requests under "Väntar på min signatur"
      (`GET /api/v1/me/reopening-requests`, the web's "Mina dokument").
17. **Attestation is prepared, not built.** Posting asks an
    `AttestationGate` (`attestation.ts`) which lets everything through
    while `settings.attestation.mode` is `off`, the only value the schema
    accepts, and refuses a mode it does not know. The voucher status is a
    text with a check (`draft | posted`) that a later migration widens.
    **What is missing**
    ([#27](https://github.com/SweRavn/ClubAdmin/issues/27), `decision-needed`): the modes and
    rules (by amount, account, cost centre, series), the statuses
    `submitted` and `attested` and their queue, never attesting one's own
    voucher, two attesters over a limit, notices, reusing the expense
    claims' attestation (ADR 0048) for claims posted by P3.9, the audit
    trail of each attestation, and how automatic postings are attested in
    their own flow.

**Consequences.**
- Money handled later (P3.6–P3.10) posts here, so a club has one set of
  books; with bookkeeping off nothing changes for those modules.
- The year's lock follows the club's bylaws, and an adopted year can only
  be opened by several people, one of them an auditor where the club has
  one.
- Reports and SIE never contain counterparts' names; vouchers show
  people only through the presenter.
- Norway's SAF-T, PDF reports, filing VAT through the authorities, bank
  feeds and keeping the books in the app are later packages.

## Amendment (P3.8, ADR 0068, 2026-12-12)

- **New posting roles** `cash_desk_income`, `cash_desk_contributions` and
  `cash_desk_costs` (`POSTING_ROLES`), with new accounts in the packs'
  charts: SE 3050 "Lagkassornas intäkter", 3055 "Lagbidrag", 4180
  "Lagkassornas kostnader"; NO 3150, 3160 and 7450.
- **Attachments on postings.** `PostingInput.attachmentDocumentIds`
  attaches documents (a team cash desk's receipts) to the voucher it
  posts, added by the system; `AccountingService.attachInTx` adds one
  later (a receipt photographed after the cup). The documents stay in
  their own folder with its audience and retention (decision 6).
- **Cost centres for groups are created on first use.**
  `AccountingService.costCentreForGroupInTx(tx, groupId)` returns the
  group's object of the dimension `cost_centre` (migration 0068's
  `group_id`), creating it with the group's name and a code from its ID
  (`G` and the last 12 hex digits; audited as
  `accounting.object.created`) when the club keeps books, and null
  without books or when the code clashes with another object's.
- **Series K "Kassa / Cash desk"** of the SE and NO packs is now used: a
  team cash desk's deposits, costs, reversals and transfers post there;
  contributions paid through P3.6 post in series B as other payments do.
- **Fee invoices post with the group's cost centre** (ADR 0065 decision
  10, [#35](https://github.com/SweRavn/ClubAdmin/issues/35), closed): each
  income line of a run, a credit note or a payment under the cash method
  carries the cost centre of its line's group.

## Amendment (retention, #28 and #37, 2026-12-13)

Maintainer's decision: **notify, then delete**.

- **The period** comes from the club's country pack
  (`retentionPurgeDate` in `packages/country-packs/src/accounting.ts`):
  Sweden keeps a year through the end of the seventh calendar year after
  the one it ended in (a year ending 2025-06-30 is deleted from
  2033-01-01), Norway five years after the year's end (2025-12-31 is
  deleted from 2031-01-01).
- **The notice.** The worker's daily `accounting:retention` (03:37 UTC, as
  `clubadmin_retention`) tells those who hold `club.accounting.read` (the
  treasurer and the club manager in the template, also the chair, the
  auditor and the board) once, 90 days before the date, in-app (category
  `club_admin`, type `accounting.fiscal_year_purge_soon`, sv/en/nb): the
  year's dates, the date it is deleted, that they may export it as SIE
  first, linking to the year's page. No amounts; the domain event
  (`accounting.fiscal_year.purge_soon`) carries IDs only. They cannot stop
  it. `accounting_fiscal_years.purge_notice_sent_at` marks it sent.
- **The deletion** is the whole year in one transaction, never a single
  voucher: `app.purge_fiscal_year(year)` deletes the vouchers with their
  lines and attachments' links, the series, opening balances, adoptions
  and reopenings with their signatures, then the year. It is the only
  path past the immutability triggers: only the retention role may run it
  (the API never connects as that role), it refuses a year that ended
  less than five years ago whatever the caller computed, and it sets
  `app.purge_fiscal_year` for its transaction; the triggers let the
  retention role delete a posted voucher, its lines, attachments and
  signed reopening signatures only while their year is being purged.
  Rows outside the year that refer to its vouchers lose the reference: a
  later year's reversal (the triggers allow clearing it only to the
  retention role), payment requests, payments, refunds, fee invoices,
  their payments and reminders, cash desk entries and transfers.
- **Documents** (ADR 0049): a document attached to a deleted voucher is
  deleted as files are (marked deleted, audited `document.deleted`, its
  stored versions removed by `documents:delete_objects`) when nothing
  else links it: another voucher, a cash desk entry, a notice, minutes or
  a meeting's agenda. Governing documents and an adoption's minutes and
  audit report are never deleted by it.
- **Audit and history.** `accounting.fiscal_year.purged` in the same
  transaction (the year's ID, the kinds of rows deleted as changed fields;
  the counts go to the job's log, IDs only). The record history keeps the
  deleted rows for its own period (two years, ADR 0017), as for the other
  retention jobs; an erased person's values in it are scrubbed as before.
- Team cash desks follow the same period (ADR 0068 amendment); they are
  purged first in the same run, so their cutoff still sees the years.

## Amendment (P3.20, ADR 0069, 2026-12-17)

- **Cost centres in a tree.** `accounting_objects.parent_id` (cost centres
  only): a group's cost centre has its parent group's cost centre as its
  parent. `costCentreForGroupInTx` creates the parents up the tree on
  first use; moving a group re-parents its cost centre in the same
  transaction; migration 0081 linked the existing ones.
- **Reports total along the tree.** A report filtered on a cost centre
  includes the lines of every cost centre below it, so the books total per
  team, per section and for the club, each amount once. The reports page
  lists the cost centres as an indented tree; `AccountingObject` carries
  `parentId`.
- A collection has no cost centre; its money summary sums its groups' own
  cost centres for those who read the books.
- Not built: the SIE 4 export still writes the cost centres flat, without
  their parents ([#44](https://github.com/SweRavn/ClubAdmin/issues/44)).

## Amendment (P3.10, ADR 0076, 2026-12-24)
- **Monthly sums.** `accounting_period_sums` keeps debit and credit per
  month, account, cost centre and project, written by a deferred trigger at
  the commit of each posting. The income statement, the balance sheet and
  the groups' money summary read them for whole months; the journal, the
  ledger, the trial balance and the VAT report still read the lines.
  `accounting:check_period_sums` compares them every night.
- **Budgets** follow the books by account and cost centre, and are adopted
  by a body as a fiscal year is (decision 15's bodies).

## Amendment (P3.9, 2026-12-24)

- New posting roles: `duty_buyouts` (income of duties bought out) and
  `payer_credits` (what the club owes its payers). Clubs on a pack's chart
  got the accounts by migration 0111 where the number was free.
- Series D is used by claims (ADR 0048 as amended), series B by buy-outs
  paid to the bank and K by those paid in cash. Postings of claims come
  attested; attestation of vouchers in general (#27) is still open.
- Purging a fiscal year also clears the voucher links of claims, payout
  batches, buy-outs and credits.

## Amendment (chart, cost centres and projects in the web app, 2026-12-26)

- **Two pages** under the books: "Kontoplan" (`/clubs/:id/accounting/accounts`)
  and "Kostnadsställen och projekt" (`…/accounting/objects`). Readers see
  the lists; `club.accounting.manage` adds, renames and (de)activates. An
  account the posting rules name says what is posted to it; it can be
  renamed only. The posting rules themselves have no page yet.
- **An account's kind may be left out** when it is added: the API takes the
  one the number has in the country's chart (`kindOfNumber`), and refuses
  with `account_kind_unknown` when the number says nothing. The chart is
  searched with `q` (the start of the number, or a part of the name).
- **`POST …/accounting/group-cost-centres`** makes the cost centres chosen
  groups (and the groups above them) lack, with the code, name and place in
  the tree that `costCentreForGroupInTx` gives on first use; both run the
  same code. A cost centre added by hand for a group (`POST …/objects` with
  `groupId`) now also gets its place in the tree. A collection has none.
- **A line takes a cost centre and a project at once**, as before; the
  voucher shows both and leads to the income statement for each.
- Postings by other modules carry the group's cost centre. Expense claims and
  team cash desk entries can carry a project too (ADR 0048 and 0068,
  2026-12-26); fees and duties bought out never do, and sign-up fees for events (P3.6) carry neither. A posted voucher never
  changes, so such a cost is moved to a project with a voucher of its own.
