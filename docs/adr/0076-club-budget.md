# 0076 — Club budget: versions that are adopted, and an outcome where each amount is counted once

**Status:** Accepted (2026-12-24, P3.10; part A, the backend, built). Builds
on ADR 0063, 0065, 0068, 0069 and 0049.

**Context.** The annual meeting adopts a budget and the board follows it up
during the year, today in a spreadsheet beside the books. A follow-up must
work for clubs that keep their books here and for those that do not, for the
club, each section and each team, and its cost must not grow with the number
of vouchers. The books' reports summed voucher lines when read (#43).

**Decision** (the maintainer accepted the prompt's recommendations,
2026-12-24).

1. **A budget has a period of its own**, one to eighteen whole calendar
   months: the fiscal year by default when the club keeps books, else the
   season. Whole months, because the books' sums are per month. One budget
   per exact period; a team's budget "today" is the adopted one that covers
   the day and started last.
2. **Versions: draft, proposed, adopted, superseded.** One draft at a time,
   and only a draft changes. Adopting needs a proposal, the body, the date
   and a second factor, and may name the meeting and its decision. A revision
   is a new version; the follow-up compares with the version asked for and
   shows the first adopted one beside it. Triggers in the database refuse a
   change of an adopted version or of the lines of anything but a draft. The
   adopting body is the country pack's (the annual meeting) until the club
   changes it.
3. **A line is for the club itself, a group or another cost centre, on an
   account (with books) or a budget category (without).** With books a
   group's line is its cost centre's, made on first use. Amounts are positive
   for income and for costs; the item says which. Monthly amounts are
   optional and add up to the line; without them it is spread evenly, in
   whole minor units.
4. **Teams fill in their own lines.** `group.budget.manage` follows keeping
   the group's cash desk and `group.budget.read` reading it, down a section
   as there; the treasurer accepts (locks) a group's lines. A collection
   holds no money and has no lines: its sum is for those who read every
   group's budget.
5. **Monthly sums of the books** (`accounting_period_sums`): debit and credit
   per fiscal year, month, account, cost centre and project. A **deferred
   trigger** on the vouchers writes them at the commit of the posting, so
   every path is covered (the API, SIE imports, closings, reversals, an older
   version of the API during a deploy) and the shared rows are locked last,
   under one lock per club, never in the middle of a payment's or a desk's
   transaction. Only the trigger and a rebuild function write them. The
   follow-up, the groups' money summary and the income statement's and
   balance sheet's whole months read them. A nightly job
   (`accounting:check_period_sums`) compares them with the lines and makes a
   year's again when they differ; adopted years on the first of the month.
   Listed in `history-exclusions.ts`: derived.
6. **The backfill is safe while clubs post.** 0100 makes the table and the
   trigger, 0101 rebuilds every year under the club's lock. A posting either
   committed before the rebuild read (it is in the sum) or waits at its
   commit and adds itself afterwards: never both, never neither. Tested by
   running both against a database that posts all the while.
7. **Without books, the modules report their own money.** A module registers
   a provider with `BudgetOutcomes` (`modules/budget-outcomes`) for the
   sources it knows, and answers with amounts per source, group and month
   from its own indexes. The rules that keep each amount counted once: a
   source has one provider (a second registration stops the API from
   starting); money that passes through two modules is reported by the one
   whose record it ends in; moving money between the club's own pockets is
   not reported; a refund is negative in the month it was made; a row belongs
   to one group, never also to its parents. Each source, and each account, is
   collected by at most one active category. What no category collects is
   shown on a line of its own, never dropped. A source nobody reports has an
   unknown outcome, not zero.

   | Source | Reported by | Amount |
   |---|---|---|
   | `fees_membership`, `fees_training`, `fees_other` | fees | paid (cash) or invoiced (accrual), an invoice's payment split over its lines |
   | `event_fees` | payments | event registrations paid less refunds; the event's group when it has one |
   | `cash_desk_income`, `cash_desk_costs` | cash desks | deposits and contributions; costs; reversals in their month; no transfers or opening balances |
   | `claims` | expenses | claims paid (P3.9), by the day they were paid; a claim charged to a cash desk ends in the desk's entry and is the desk's cost, not a claim |
   | `buyouts` | duty buy-outs | buy-outs paid, by the day they were paid, less refunds in the month of the refund; one whose money went to a cash desk is the desk's deposit, and its refund the desk's reversal |

8. **Papers for the meeting.** The API puts the figures together when they
   are asked for and keeps them with the paper (names of groups, accounts and
   categories, never people); the worker lays them out as a PDF. The document
   exists at once, waiting, and becomes readable when the PDF is made; our
   own PDF is not scanned. Papers are attached to the agenda item with the
   key `budget` or `annual_report` (keys on the packs' templates; older
   agendas by the pack's title), and asking again replaces them there. They
   go into a folder of the club's own for those whose roles read its budgets
   unless another is chosen; a paper on an agenda is read by the meeting's
   readers (ADR 0049).
9. **Entitlement** `finance`; budgets on accounts also need `accounting`.
10. **Retention**: budgets go when the books of their period go
    (`accounting:retention`), with or without books; the database refuses it
    earlier than five years after the period, whoever asks.

**Consequences.**

- Postings of one club commit one at a time (the sums' lock is held for the
  end of the transaction only). A long SIE import holds it while it commits.
- A posting costs three more statements at its commit (the year's lock, the
  club's lock, the sums), whatever the amount of data; the request budgets of
  the cash desks' entries, reversals and transfers grew by that.
- An income statement for part of a month still reads the voucher lines.
- The sums carry no foreign keys to accounts and objects (the lines have
  them): checking them would lock rows at the commit.
- A budget on categories in a club with books is followed by the accounts of
  each category; an account in no category lands on the line without one.
- The drill-down is the ledger (with books) or the module's own list; the
  budget's pages link to them (part C).

**As implemented: the screens (part C, budget half).**

- `GET …/budget-versions/{id}/sheet?unit=` gives the editor one group (or the
  club itself) with its lines and every group's total: reading a version's
  lines page by page and adding them up on each page view would grow with the
  number of teams.
- Adoption takes either a decision already written on the meeting's item
  (`decisionId`) or a new one (`decision`: the item and the text), which is
  written in the same transaction and needs the right to edit that agenda.
  Saving an agenda keeps the ID of a decision whose text is unchanged, so the
  link survives later edits of the minutes. "Fastställ budget" is shown on an
  item from the template's budget row (key `budget`), from the meeting's day.
- "Fill from last year" is a choice when the draft is made (last year's
  outcome, its budget, or empty). An existing draft is not refilled, which
  would overwrite what teams have written.
- The preview of the papers is the version's own table for the whole club; the
  PDF has the same figures.
- With books the follow-up links each account to the ledger, filtered by the
  group's cost centre; without books to the module's own list where it has one.
- A group's detail says `canReadBudget` and `canManageBudget`. The app
  prefetches the budget and its drafts' lines with the group. A team's lines
  are filled in there per whole period; changing an amount keeps the months'
  shares. Saving needs coverage: a draft may be locked meanwhile, and an
  outbox write that is refused later would be lost work.

**Alternatives.** Summing voucher lines when read: simpler, but the cost
follows the year's vouchers. Writing the sums in the posting code: misses
other paths and an older API during a deploy, and takes shared locks early.
A budget per season only: the books and the annual meeting work per fiscal
year.

## Amendment (part B, 2026-12-25)

Part B changes nothing in the budget. Fee runs in a job and the fee CSV are in
ADR 0065, one group's automations, the new triggers and applet files in ADR
0066 (their amendments of the same date).
