# 0068 — Team cash desks: a group's money in the club's name, its own ledger, posted with the group as cost centre

**Status:** Accepted (2026-12-12, P3.8; maintainer's decisions of
2026-12-12). Amends ADR 0063 (posting roles, attachments on postings, cost
centres for groups), ADR 0064 (the purpose `cash_desk_contribution`), ADR
0065 (decision 10 is now built) and ADR 0066 (the triggers
`cash_desk.contribution_paid` and `cash_desk.contribution_due`).

**Context.** A team's money (kiosk takings, prize money, what the
families pay for a cup) is kept by a team manager in a spreadsheet, a
private bank account or an envelope, and the treasurer sees it once a
year if at all. The club is responsible for that money: it is the club's,
and where the club must keep books (Bokföringslagen, bokføringsloven) it
belongs in them. P3.5 gave clubs books (ADR 0063), P3.6 payments
(ADR 0064) and P3.7 fees (ADR 0065); P3.8 keeps each team's money where
the club can see it and lets the families pay contributions as they pay
event fees. The scope is `docs/prompts/P3.8-team-cash-desk.md`; the
maintainer accepted all eleven proposals on 2026-12-12.

**Decision.**
1. **A module of its own** (`apps/api/src/modules/cash-desks/`, migration
   0078): eight club-owned tables `cash_desks`, `cash_desk_categories`,
   `cash_desk_entries`, `cash_desk_entry_receipts`,
   `cash_desk_contributions`, `cash_desk_contribution_shares`,
   `cash_desk_transfers` and `cash_desk_reconciliations`, each with RLS,
   record history and `updated_at`; person IDs in
   `cash-desks.references.ts`. It uses accounting, payments, documents and
   fees (who pays for a person) through their services only.
2. **One desk per group, created by the treasurer** (a team, a training
   group or a section; unique per group), never automatically. Team money
   is only ever the club's: the desk's **holding** is `club_account` (the
   club's main account, the desk tracks the team's share), `own_account`
   (a separate account in the club's name) or `cash` (a till), with an
   optional asset account from the chart (without books, a label). An
   opening balance is an `opening` entry. The desk keeps **its own
   ledger**, so it works whether or not the club keeps its books here.
3. **The balance is a column.** `balance_minor` (and `held_minor`, below)
   change only under the desk's row lock in the entry's transaction, which
   also takes the entry's number (`L-1`, `L-2`, … per desk, written on the
   receipt). Nothing sums the ledger to show a balance; tests compare the
   column with the sum.
4. **Entries are never edited or deleted.** Kinds: `deposit`, `cost`,
   `contribution` (written by the payment handler), `transfer_in`,
   `transfer_out`, `opening` and `reversal`; the amount is signed (in
   positive, out negative, checked by the table). A trigger refuses every
   change except setting the voucher once, the receipt status with its
   explanation once, the people (merging) and `updated_at`, and deletes by
   anyone but the retention role. A mistake is **reversed**: a new entry of
   the opposite amount dated the day of the reversal, with a reason and its
   own posting. A keeper reverses their own deposit or cost on the day they
   recorded it; anything else (others' entries, later days, opening
   balances) needs `club.cash_desks.manage` and a second factor.
   Contributions are reversed only by a refund, transfers by a transfer
   back. An entry carries an outside payee as text (a shop, a cup
   organiser), never a member's name; a contribution's entry refers to the
   person by ID.
5. **Categories are the club's**, seeded from the country pack when the
   club's first desk is created (`cashDesks` in the SE and NO packs: five
   income and five cost categories, each with an account of the pack's
   chart or one of the new posting roles, and the pack's exempt VAT code).
   The treasurer adds, renames, re-accounts and deactivates them; keepers
   only choose an active one. A category with a VAT rate splits the VAT
   onto its own line; income takes an output code, costs an input code.
6. **Posting** (ADR 0063 amendment). A deposit or cost posts in **series K**
   (the desk's asset account, or the `bank`/`cash` role, against the
   category's account or role) with **the group's cost centre**, created on
   first use by `AccountingService.costCentreForGroupInTx`. Its receipts
   become the voucher's attachments (`PostingInput.attachmentDocumentIds`;
   a receipt added later is attached to the voucher too). A paid
   contribution posts in **series B** (bank against
   `cash_desk_contributions`, the cost centre, the person as counterpart),
   a refund the reverse. A transfer posts one voucher in series K; the
   opening entry and the transfer's two entries post nothing of their own.
   Posting runs under a savepoint and never stops an entry: without books,
   in another currency than the books' or on a refused posting, nothing is
   posted (logged by source and code).
7. **Receipts are documents** (ADR 0049) in the desk's own receipt folder
   (folder purpose `receipts`, created with the desk, hidden from the
   archive's lists), whose audience is the roles that hold a cash desk
   permission when the desk is created: the group's roles with
   `group.cash_desk.*` and the club's roles with `club.cash_desks.*`, never
   the whole group. Uploads go through the desk
   (`POST …/receipt-uploads`, `…/receipts/{documentId}/versions/{versionId}/uploaded`,
   `GET …/receipts/{documentId}/download`): JPEG, PNG or PDF up to 15 MB,
   scanned by ClamAV before anyone can download them, at most five per
   entry. Receipts cannot be renamed, replaced, moved or deleted, and the
   folder cannot be changed or deleted (`folder_receipts`,
   `document_receipt`). The app shrinks a photo to at most 2048 px as a
   JPEG drawn anew, so EXIF and location are dropped, as profile pictures
   do (ADR 0061).
8. **A cost needs a receipt or an explanation**, but recording never waits
   for one: a cost with neither is recorded with the receipt status
   `missing`, counted in the treasurer's overview and found with the
   ledger's filter until the keeper attaches a receipt or writes the
   explanation (an own voucher). *Deviation from the prompt:* its data
   model had no `missing` status; refusing the cost would have made the
   keeper keep it outside the desk until the photo is found.
9. **Contributions** (lagbidrag) are **payment requests, not invoices**: a
   title, an amount per person, a due date and who. A preview (nothing
   written) lists the recipients and those with nobody to pay (a child
   without guardians or a chosen payer); confirming opens **one P3.6
   request per person in one statement** (purpose `cash_desk_contribution`,
   ADR 0064 amendment), with the payer from `fee_payers` when
   the family chose one, else none, so any guardian who acts for the child
   or the adult participant pays. An idempotency key makes a repeated
   confirmation return the first. The payments module calls this module's
   handler in the payment's transaction: a paid share writes a
   `contribution` entry and posts it, a refund a reversal. A keeper cancels
   one share (with a reason) or the whole contribution; a share whose
   payment is under way, or that is paid, stays (a paid share goes back only
   by the treasurer's refund in P3.6). A participant who leaves the group or
   the club has open shares cancelled by the API job `cash_desks:left`. No
   number, PDF or reminder fee, and no block on leaving or erasure.
   *Deviation from the prompt:* the recipients are the group's current
   participants (open memberships that take part, guests excluded), not
   derived from `group_seasons`.
10. **Notices and reminders.** A confirmed contribution notifies each
    share's payer, else the guardians who act for the person, else the
    adult person, never a child (notification type
    `cash_desk.contribution`, account category, mandatory email). A keeper
    reminds the unpaid shares at most once a day
    (`cash_desk.contribution_reminder`). Notices are fixed texts with a link
    to "Avgifter och betalningar", without amounts or names.
11. **Money held for a desk.** Contributions are paid to the club's own
    Swish agreement (ADR 0064), so for a desk kept in `own_account` or
    `cash` the paid amount is added to `held_minor` and shown as "att föra
    över" until the treasurer records a transfer of held money (no entries,
    one voucher bank → the desk's account). Moving a desk to
    `club_account` releases what it holds.
12. **Transfers** between two desks or a desk and the club, in the club's
    currency: two entries (or one, against the club) and one voucher.
    Desks are locked in ID order so two transfers never deadlock.
13. **Reconciliation** of a desk through a date against the bank
    statement or the counted cash, with the desk's balance on that date,
    the difference and a note. Nobody reconciles a period in which they
    recorded entries themselves; a reconciliation never goes back, and
    after it entries and reversals dated on or before its date are refused
    (`cash_desk_reconciled`). There is no attestation of entries: it waits
    for ADR 0063's attestation
    ([#27](https://github.com/SweRavn/ClubAdmin/issues/27)).
14. **The desk is continuous, the figures are per period.** A desk's page
    shows the balance today and the period's totals per category (the
    group's season containing today by default, else the calendar year);
    the treasurer's overview reads one row per desk (keyset) with the
    period's income and costs (the calendar year by default), held money,
    costs with a missing receipt, the last reconciliation and the club's
    sums per currency, and exports the period's entries as CSV (no names,
    no person IDs; cells never read as formulas). Closing a desk needs a
    zero balance, nothing held and no open contribution; a closed desk is
    read only.
15. **Permissions** (ADR 0046: permissions decide, never role names), none
    on behalf of someone:
    - `group.cash_desk.manage` (team manager in the template): records,
      receipts, contributions, reminders, cancellations, own reversals.
      Owners of a group neither derive it nor may give it.
    - `group.cash_desk.read` (head coach and team manager): the desk, its
      entries, receipts and who has paid. Owners may give roles with it,
      so they can still appoint head coaches.
    - `club.cash_desks.read` (treasurer, chair, vice chair, auditor): every
      desk, read only, the overview and the export.
    - `club.cash_desks.manage` (treasurer): creating, changing and closing
      desks, transfers and reversals of others' entries (all with MFA),
      categories, reconciliation. It also keeps every desk.
    - `cash_desk.summary.read` (resource, given by no role): the families'
      view, the balance and the totals per category, no names, receipts
      or per-person lines, for the group's participants and the guardians
      who act for them, only when the desk shares it (`shares_summary`, off
      by default).
    - Paying a contribution is P3.6's `payment.pay`. A cancelled share's
      reason is shown only to those who keep the desk, never in exports,
      notices or the data export.
16. **Automations** (ADR 0066 amendment): the event trigger
    `cash_desk.contribution_paid` and the date trigger
    `cash_desk.contribution_due` (unpaid shares, N days before or after the
    due date), both needing `club.cash_desks.manage` (checked in the club,
    as ADR 0066 decision 7 does; issue #39, maintainer's decision of
    2026-12-13), and the official applet
    `clubadmin.cash-desk-contribution-reminder` ("Påminnelse om
    lagbidrag"). The treasurer installs them: the built-in Treasurer
    template holds `club.automations.manage`, and installing still needs
    every permission the applet needs. Clubs give a team's members (a
    parent or, by the club's rules, an older player) the right to keep
    their team's desk through group roles; a keeper installing an
    automation for their own desk only (group-scoped automations) is
    planned for P3.10. Domain events carry IDs only:
    `cash_desk.entry_recorded`, `cash_desk.contribution_requested`,
    `cash_desk.contribution_paid`, `cash_desk.contribution_reminded`.
17. **Entitlement:** the existing `finance` feature for every endpoint;
    asking for, reminding and cancelling contributions also need
    `payments` (`@RequiresEntitlement` now takes several features, all
    needed). Both are always on with billing off. A family's own requests
    stay readable on "Avgifter och betalningar" whatever the entitlement.
18. **Audit and history.** Every change is audited with IDs and amounts
    only: `cash_desk.created|changed|closed|transferred|reconciled`,
    `cash_desk_category.created|changed`,
    `cash_desk_entry.recorded|reversed|receipt_attached` and
    `cash_desk_contribution.requested|cancelled|share_cancelled|reminded|paid|refunded`.
    Every table has record history; the data export scrubs a share's
    cancellation reason.

**API** (`/api/v1/clubs/{clubId}/…`, tag `cash-desks`): `GET|POST
cash-desks`, `PATCH cash-desks/{deskId}`, `POST cash-desk-transfers`,
`GET|POST cash-desks/{deskId}/reconciliations`, `GET cash-desks/export`,
`GET|POST cash-desk-categories`, `PATCH cash-desk-categories/{categoryId}`,
`GET groups/{groupId}/cash-desk` and `…/cash-desk/summary`,
`GET|POST cash-desks/{deskId}/entries`, `POST …/entries/{entryId}/reversal`
and `…/receipts`, the receipt upload, uploaded and download routes,
`GET|POST cash-desks/{deskId}/contributions`,
`GET …/contributions/{contributionId}`, `POST …/reminders` and
`…/cancellations`. A group's detail says whether the viewer reads or
keeps its desk (`canReadCashDesk`, `canManageCashDesk`). *Additions to the
prompt:* the list of reconciliations and the receipt's uploaded and
download routes (receipts are reached only through the desk).

**UI.** Web: the treasurer's "Lagkassor" (overview, creating desks and
transfers with a second factor, CSV export) and categories page under
the club's administration; a group's "Lagkassa" page with the ledger,
filters, receipts and vouchers, recording with receipt files, an
explanation or a receipt added later, own reversals, contributions with
their preview, reminders and cancellations, and for the treasurer
holding, sharing, reconciliation and closing; the families' summary on
the group page when shared; contributions on "Avgifter och betalningar"
titled after the desk ("F2017: Cup i Göteborg"); a voucher from a desk
links to the overview. App: "Lagkassa" from the group page (prefetched,
cache first) with the balance, "Ny insättning", "Ny utgift" with "Fota
kvitto", the entries and their receipt marks, "Be om lagbidrag" with the
preview, a contribution's shares and "Påminn", and the treasurer's
overview read only. An entry made in the app goes through the offline
outbox with an idempotency key: the entry first, then its photos (kept in
the app's files until uploaded) are uploaded and attached. *Deviations
from the prompt:* keepers can also do everything on the web; the
families' summary is on the web only so far.

**Consequences.**
- Every team's money is in the club's books under the group's cost
  centre, so the club budget (P3.10) can follow each team up; fee invoices
  now carry the same cost centre (ADR 0065).
- No request sums a ledger: the overview's cost follows the page of desks
  and the period's entries of those desks, by their (`club_id`, `desk_id`,
  `entry_date`) index.
- Because the receipt folder's audience is set when the desk is created, a
  role that gains a cash desk permission later reads receipts through the
  desk's routes, which check the permission, not through the archive.
- Left for later: a desk by ID, so
  a voucher can link to its entry, the documents left unused when an app
  upload is retried, cancelling shares in the app, and the first run of
  Maestro flows 32 and 33 in CI
  ([#38](https://github.com/SweRavn/ClubAdmin/issues/38)); attestation of
  entries (#27).

**Alternatives considered.**
- *Desks as accounting objects only* (a cost centre and its ledger
  report): clubs without books in ClubAdmin would have nothing, and the
  team's balance would depend on the treasurer's posting rules.
- *Contributions as fee invoices* (P3.7): numbers, PDFs, reminder fees
  and a block on leaving are too heavy for 300 kr to a cup; a payment
  request is what a family already pays for an event.
- *A Swish agreement per team*: each would need its own agreement and
  certificate from the bank; money held for a desk until the treasurer
  moves it keeps one agreement per club (ADR 0064).

## Amendment (retention, #37, 2026-12-13)

- **`accounting:retention`** (ADR 0063 amendment of the same date) deletes
  a desk's rows after the country pack's accounting period, before the
  fiscal years in the same run. The cutoff (`retentionCutoff`) is the last
  day past retention: a day in one of the club's fiscal years follows that
  year, a day outside them (or a club without books) its calendar year,
  and the cutoff never reaches into a year still kept.
- **One transaction per desk** (`app.purge_cash_desk(desk, through)`, the
  retention role only, refused for a date less than five years back):
  entries dated through the cutoff with their receipt links; transfers
  with both their entries (also the other desk's); reconciliations
  through it; closed or cancelled contributions due by then, last changed
  by then and with no entry left, with their shares. An entry a later
  entry reverses stays with that entry, a transfer while one of its
  entries stays; open contributions stay. A closed desk with nothing left
  is deleted (its receipt folder stays, empty of the deleted receipts).
- **The balance stays right.** `cash_desks.purged_minor` keeps the sum of
  the deleted entries; a reconciliation's balance through a date adds it.
  The running balance is not changed.
- Receipts linked nowhere else are deleted as files (ADR 0049); audited as
  `cash_desk.purged` (the desk's ID, the kinds deleted); `payments:retention`
  now waits until a share no longer refers to its payment request.

## Amendment (P3.20, ADR 0069, 2026-12-17)

- **A section's own desk.** A section has a desk like any group, for its
  own money; the teams' desks stay theirs, and money between them moves as
  a transfer. Its entries post with the section's cost centre, which is
  the parent of its teams' cost centres.
- **The money summary** (`GET /groups/{groupId}/money-summary`,
  `group.money_summary.read`): a section's or collection's groups with
  their desks' balances and, for those who read the books, their cost
  centres' income and costs in the current year, each amount once;
  computed on read, nothing posted. A section's is for its desk's readers
  and keepers (who read every desk below it) and the club's desk readers;
  a collection's only for the club's (`club.cash_desks.read` or
  `club.cash_desks.manage`). A collection has no desk.

## Amendment (P3.9, 2026-12-24)

- **Claims charged to a desk** (question 8 of P3.8): when the attester
  chooses it, the claim's cost is written in the desk when the claim is
  paid. The club's account paid, so for a desk held elsewhere the desk owes
  the club until a transfer of the kind `owed`. The choice defaults to what
  the desk suggests only in the apps; a client that does not send it charges
  nothing.
- **Duties bought out** go to the desk when the quota says so: category
  `income.duty_buyouts`, one deposit per buy-out, reversed by a refund.
- The gaps of [#38](https://github.com/SweRavn/ClubAdmin/issues/38): a desk
  can be read by its ID, a retried receipt upload continues with the same
  document (an upload key), and receipts nobody attached are deleted after
  48 hours.

## Amendment (2026-12-26): a project on an entry

- A deposit or a cost can name one of the club's active projects
  (`cash_desk_entries.project_id`, migration 0143), on the web and in the
  app. The keepers get names and IDs only (`GroupCashDesk.projects`), from
  the same source as expense claims (ADR 0048); nothing is shown when the
  club keeps no books here or has no active project.
- The cost centre is always the desk's group's. The posting carries both.
  An entry is never edited, so neither is its project; a reversal keeps it.
- A claim charged to the desk gives its entry the claim's project. Transfers,
  contributions and opening balances have none.
- The CSV export has the column `project` last.
