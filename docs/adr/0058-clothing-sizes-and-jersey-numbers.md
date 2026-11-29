# 0058 — Clothing sizes and jersey numbers

**Status:** Accepted (2026-11-29, P2.11).

**Context.** Clubs order kit for cups, seasons and new sets of jerseys
and collect everyone's sizes by hand each time; children's sizes go out of
date within months. Jersey numbers are kept in spreadsheets. The maintainer
asked (2026-11-29) for sizes and numbers per person in the club, kept up to
date by asking twice a year until the person turns 20, with the question
going to the guardians for younger children.

**Decision.**
1. **Sizes belong to the person**, not to a club: one global row
   (`person_clothing_sizes`: top, bottom, shoe, when last confirmed and by
   whom). A child in two clubs has one set of sizes and is asked once. The
   person and the guardians who act for them (`act_on_behalf`, parents and
   legal guardians) set and confirm them; RLS limits the table to the
   person, the family and, in a club's transaction, the club's members
   (ADR 0023). Sizes come from a fixed catalogue (`GARMENT_SIZES`:
   children's heights 80–176 and XXS–4XL; `SHOE_SIZES`: EU 20–50).
2. **Jersey numbers belong to the team membership**: `jersey_number`
   (0–99) on a group membership that takes part, unique among the group's
   open memberships (`jersey_number_taken`). A player may have different
   numbers in different teams.
3. **Who sees them.** The person and their guardians; the leaders of the
   person's groups (`group.sizes.read`: head coach, assistant coach, team
   manager; owners of the group or its parents); holders of
   `club.sizes.read` for every active member of the club, with the CSV
   export (club managers and the new template club role
   **Klädansvarig**, `kit_manager`, from the club types; migration 0064
   renamed it from "Materialansvarig", which clubs often use for their own
   role for balls and nets). Teammates do
   not see sizes. Numbers are given by `group.jersey_numbers.manage`
   (the same coaches; also those who manage the group's members and its
   owners). Sizes are sensitive (they say something about a child's body):
   never in notices, logs or the general member export; the history shows
   that they changed, not the values.
4. **The twice-yearly question.** In the club's check months
   (`clubs.size_check_months`, else the country pack's `sizeCheck.months`:
   February and August in Sweden and Norway, the season starts), for active
   members under `sizeCheck.untilAge` (20) whose sizes were not confirmed in
   the last 90 days, the worker (`notifications:size_checks`, daily) sends
   `sizes.check`: to the person from the club's child age
   (`clubs.size_check_child_age`, else the country's consent age, 13) when
   they have a login, otherwise to the guardians who act for them. Once per
   person and half-year (the dedupe key), whichever club asks first.
   "Ja, stämmer" on the sizes page confirms without changes.
5. **Retention.** The sizes are deleted a year after the person's last
   club membership ended (`sizes:retention`, daily) and at once on erasure.

**Consequences.** The clubs' kit managers get one list and one file
instead of collecting sizes by hand; the question keeps children's sizes
current without the club having to ask. A size for a specific supplier's
chart, ordering and payment are out of scope.

## As implemented (P2.11, 2026-11-29)

- Endpoints: `GET /me/sizes`, `PUT /me/sizes/:personId`,
  `POST /me/sizes/:personId/confirm`, `GET /groups/:id/sizes`,
  `GET /clubs/:id/sizes` (one group's with `groupId`), and CSV exports at
  `GET /groups/:id/sizes/export` and `GET /clubs/:id/sizes/export`
  (audited `sizes.exported`). The prompt's export through the member-export
  pipeline was not needed: a club's sizes are a small file made at once.
- `PATCH /groups/:id/memberships/:membershipId` sets the jersey number.
- The question's notice links to the sizes page (web `/me/sizes`, app
  Settings → Storlekar), where "Ja, stämmer" is; the notice itself carries
  no action and no sizes.
- The club's settings page for the months and the child's age is on
  "Föreningens storlekar" for those who change the club's settings.
- The app shows and changes one's own and one's wards' sizes and shows a
  team's list read-only to its leaders; numbers are given and lists
  exported on the web.
