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
    (`accounting:retention`) is not built yet: the first SVK year to reach
    its end is 2032
    ([#28](https://github.com/SweRavn/ClubAdmin/issues/28)).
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
