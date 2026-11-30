# MISTRAL.md

Working rules for agents other than the maintainer's main agent. Read
`CLAUDE.md` first: everything there applies. This file adds how to work in
parallel with the main agent and what reviewers check first. Your work is
reviewed before it is merged; work that breaks these rules is sent back.

## Branch and merging

- Work on your own branch, `agent/<agent>/<work package>` (e.g.
  `agent/mistral/p3.4-dietary-choices`), created from the latest `main`.
  Never push to `main` and never force-push a branch someone else uses.
- The main agent keeps working on `main`. Merge `main` into your branch
  often (at least before every push and before asking for review):
  `git fetch origin main && git merge origin/main`. Do not rebase a pushed
  branch.
- Conflicts in generated files are solved by regenerating them, never by
  hand: `packages/api-client` (`pnpm api:client`), the mobile licences
  (`pnpm --filter @clubadmin/mobile licenses:generate`). In the message
  catalogues (`packages/i18n/messages/*.json`) keep both sides' keys.
- **Migrations**: take the next free number on `main` when you start. If
  `main` gets a migration with the same number before your branch is
  merged, rename yours to the next free number (and its entry in
  `packages/db/migrations/meta/_journal.json`). Never touch a migration that
  is already on `main`.
- **Open a draft pull request** against `main` as soon as you push the
  branch the first time: a Conventional Commits title, and in the body the
  prompt or issue it implements (`Closes #<n>` for an issue) and what is
  left to do. CI runs on the pull request on every push; check its result,
  a red CI is not ready for review.
- Node.js: CI uses the version in `.nvmrc` (24). Without Node 24 you may
  run the checks on Node 22 (decided by the maintainer): relax `engines` in
  `package.json` for the run (`sed -i 's/">=24.11.0 <25"/">=22.6.0"/'
  package.json`) and restore it before committing (`git checkout
  package.json`). Never commit a changed `engines`, lockfile or tool
  version. CI on your branch, on Node 24, is the final check.
- **The pull request is where you and the reviewer talk.** When the work is
  done, CI is green and everything below passes, mark the pull request
  ready for review. The maintainer's main agent reviews it with comments on
  the lines and a summary. Answer every comment in its thread: fix it and
  push (say which commit), or say why not. Ask your questions there too.
  Design decisions go to the maintainer, who answers there or in the issue.
  Never approve or merge your own pull request; the maintainer or the main
  agent merges it when it is approved and green.

## Before every commit

Run, and fix everything they report (do not commit with failures, do not
weaken a test or a lint rule to make it pass):

```
pnpm lint
pnpm typecheck
pnpm test
pnpm --filter @clubadmin/mobile test        # when you touched the app
pnpm test:integration                       # when you touched the API or the database (needs pnpm dev:services)
pnpm commits:check
```

Commits: Conventional Commits with one scope (`feat(dietary): ...`),
signed off (`git commit -s`). Small, reviewable commits: for a large
prompt, part A (data, API, tests) and part B (web, app, seed, end-to-end
tests, docs), each green on its own.

## Do it like the existing code

- **Find the closest existing feature and follow it file by file.** The
  prompt names it (for P3.4: the clothing sizes, P2.11). Copy its
  structure, naming, tests and docs; change only what the prompt changes.
  When something in the prompt and the code disagree, follow the code and
  say so in your summary.
- Implement only what the prompt scopes. No refactoring of unrelated code,
  no new dependencies unless the prompt asks for them (and then only with an
  allowed licence, `docs/licensing.md`).
- If you are unsure about a design question, stop and ask the maintainer
  instead of guessing. Write the question and your proposal.

## What reviewers check first

These are the mistakes that are easiest to make and most expensive to miss:

1. **Data that leaks between clubs or people.** Every new table has RLS
   (club-owned: `club_id` and `app.enable_tenant_rls`; global: a policy with
   the `app.*` helpers). Every endpoint declares its access in
   `@Endpoint(...)`; permissions are checked by the authorization module,
   never by ad hoc role checks. Every new endpoint is in the permission
   matrix (`apps/api/src/testing/scenarios.ts`) so the club-B-gets-404 test
   covers it. Every new policy has allow **and** deny tests.
2. **People only through the presenter.** Names and person details in
   responses, exports, notices and lists come from
   `PeopleService.summaries(...)` and `PersonPresenter`. Protected people are
   counted, not named, for those who may not see them.
3. **Sensitive data.** Health data and anything revealing religion is
   sealed with the field-encryption helpers, redacted in the history
   (`redact => ARRAY[...]`), never in logs, notices, emails, push, calendar
   or chat. Log IDs only.
4. **Audit and history.** Every change to personal data writes an audit
   event in the same transaction; every new table calls
   `history.enable_history(...)` and, with `updated_at`,
   `app.enable_updated_at(...)`.
5. **Erasure, retention, data export, person merge.** A new table with
   person IDs: copy the latest `privacy.erase_person` in full into your
   migration and add your table; declare the columns in
   `<module>.references.ts`; include the data in the person's data export;
   add a retention task if the prompt names one.
6. **Request budgets.** Every endpoint the apps call is in
   `apps/api/src/request-budgets.integration.test.ts`. No N+1 queries; lists
   are keyset-paginated; queries start from the person, club or group.
7. **i18n.** No user-facing literals. Every new key in `sv`, `en` **and**
   `nb`, real translations (not English copied).
8. **The app's layout** (ADR 0059): sizes from the theme (`useTheme()`),
   never literals; touch targets 44 pt.
9. **Docs in the same change**: the ADR the prompt asks for, the domain
   model, GDPR, seed data, the roadmap.

## Things not to do

- Do not disable RLS, a lint rule, a test or a CI check.
- Do not edit a migration that is on `main`.
- Do not commit secrets, `.env` files or generated build output.
- Do not add model names or agent identifiers to code, commits or docs.
- Do not approve or merge pull requests, and do not resolve a reviewer's
  thread yourself; answer it and let the reviewer resolve it.

## Node.js Version for Testing

The project specifies Node.js 24.22.0 in `.nvmrc` and `package.json` engines field.
However, **Node 22.23.5+ is functionally sufficient** for development and testing.

### Temporary Node Version Change for Testing

If you need to run tests but only have Node 22 available (which supports all required
features including import attributes), you may temporarily change the Node version
requirement:

```bash
# Before testing
sed -i 's/">=24.11.0 <25"/">=22.6.0"/' package.json

# Run your tests
pnpm install
pnpm typecheck
pnpm lint
pnpm test

# After testing, before committing
 git checkout package.json
```

This is allowed because:
- Import attributes (`import ... with { type: 'json' }`) are supported since Node 22.6.0
- All TypeScript features used are compatible with Node 22
- No Node 24-specific runtime features are used
- The engines field is for guidance, not a hard technical requirement

**Important:** Always restore the original `package.json` before committing.

## CI on GitHub

When you push a branch to GitHub, **CI will automatically run** on GitHub Actions.
The workflows are defined in `.github/workflows/` and will:

1. Check out your branch
2. Set up the correct Node.js version (24.22.0 from `.nvmrc`)
3. Install dependencies
4. Run linting, type checking, and tests
5. Report results

So you can push your branch and GitHub CI will validate it.
