# S.3 — Laganda against the NCSC's recommendations

**Phase:** Security  **Depends on:** S.2

## Goal
Laganda follows every recommendation of the Swedish National Cyber Security
Centre (NCSC) that applies to it, and says openly where it does not.

Source: https://www.ncsc.se/sv/cybersakerhet/cyberhotlandskapet/

## Scope
1. Read the page and the recommendations it links to. Note the date of the
   version that was read.
2. List every recommendation with one of: met (where: code, test or
   document), partly met, not met, does not apply (why). Separate what the
   product does, what the operator of a server does and what a club does.
3. Compare with the threats in `docs/security.md`: a threat the NCSC
   describes and we do not is added there.
4. Propose the work for everything partly or not met, by risk and size, for
   the maintainer to decide on. Small gaps can be closed at once; each of the
   others becomes a GitHub issue (label `security`).
5. The operator's part goes into `docs/operations/production.md`.

## Acceptance criteria
- [ ] The list is in `docs/`, with a source for every recommendation.
- [ ] Nothing is called met without a reference to what meets it.
- [ ] Every gap has an issue or a decision.
