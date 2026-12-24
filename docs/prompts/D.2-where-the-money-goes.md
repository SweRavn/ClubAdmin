# D.2 — Where the money goes in the club

> Designed 2026-12-24 (ADR 0083, accepted). Not started; after P3.10.

## Context
Read first: `CLAUDE.md`, `MANIFESTO.md`, **ADR 0083**, ADR 0076, ADR 0069,
ADR 0063, ADR 0073 (profiles), `docs/performance.md`.

What exists already: outcomes per cost centre and month
(`accounting_period_sums`, or `BudgetOutcomes` without books), sections as a
tree, the follow-up for those who hold `club.budget.read`.

## Goal
A member opens "Vart pengarna går" and understands in a minute what the club's
parts bring in and cost, and who carries whom.

## User stories
- As Anna (parent), I see that children and youth brought in 80 000 kr more
  than they cost last year and that the seniors cost 65 000 kr more than they
  brought in, and I read the board's comment on why.
- As Eva (treasurer), I choose that the hall's rent is divided by hours of
  activity, and see how the picture changes before I save.
- As Eva, I limit the page to the board, and see the sentence the members get.
- As Karin (leader of a team of four), my team's figures are shown with the
  section's.

## Data model
- `money_flow_settings` (one row per club: `audience` `members | board`,
  `sharing` `none | members | hours | shares`, `comment`, `visible_from`).
- `money_flow_shares` (`group_id`, `share`), for the shares the club writes.
Club-owned: RLS, history, audit for every change. No table for the figures:
they are read from the outcomes.

## API
| Method | Path | Permission |
|---|---|---|
| GET | `/clubs/{clubId}/money-flow?year` | `club.money_flow.read` (every member; the board when limited) |
| GET, PUT | `/clubs/{clubId}/money-flow/settings` | `club.budget.read` / `club.budget.manage` |
| GET | `/clubs/{clubId}/money-flow/preview` | `club.budget.manage` |

Limited, a member's answer is `200` with `limited: true` and no figures.

## UI
Web and app: a bar per part (brought in, cost), the difference in words, the
way shared costs were divided, the sources covered, the board's comment. The
bars have a table for screen readers. Settings on the web.

## Acceptance criteria
- [ ] Totals equal the budget's follow-up for the same period, with and without
      books
- [ ] The parts add up to the club, also with shared costs divided (whole
      minor units, the rest to the largest part)
- [ ] A group under five members cannot be worked out by subtraction, over
      years either
- [ ] Limited: no figure in the answer to a member, only the sentence
- [ ] No names and no pay or reimbursement line in a member's answer
- [ ] Children's own accounts see the same page as other members
- [ ] Allow and deny tests, matrix, tenant isolation, request budget, sv, en,
      nb, a help page

## Out of scope
Comparing clubs, badges, advice, forecasts, showing it on the public page.
