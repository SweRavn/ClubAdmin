# 0062 — Dietary choices and allergies

**Status:** Accepted (2026-12-04, P3.4).

**Context.** Whoever cooks for a cup, a camp or an away trip asks every
family the same questions each time: who is vegetarian, who cannot eat
pork, who has a nut allergy and how bad it is. The answers end up in
spreadsheets and chat threads. Allergies are health data, and halal or
kosher can reveal religion: both are special categories of personal data
(GDPR art. 9). The maintainer confirmed the proposed decisions on
2026-12-04, with two answers to the open questions: a child's needs rest
on the guardian's explicit consent, and "severe" is marked per allergy.

**Decision.**
1. **On the person, global**, like clothing sizes (ADR 0058): one row per
   person (`person_dietary_needs`) shared by every club. A person in two
   clubs is asked once.
2. **A fixed catalogue** (`DIETARY_CHOICES` in `packages/shared`) in two
   groups: preferences (`vegetarian`, `vegan`, `pescetarian`, `halal`,
   `kosher`, `no_pork`, `no_beef`) and intolerances and allergies
   (`lactose_intolerance`, `milk_allergy`, `gluten_free`, `nut_allergy`,
   `peanut_allergy`, `egg_allergy`, `fish_allergy`, `shellfish_allergy`,
   `soy_allergy`, `sesame_allergy`, `other_allergy`), plus a free-text
   note of at most 300 characters. **Each chosen allergy can be marked
   severe** (a trace is dangerous, e.g. an adrenaline pen), so the counts
   say "1 nötallergi (svår)" and the kitchen list names which allergy is
   severe. A value from a newer catalogue is kept and counted as `other`
   ("Annat").
3. **Explicit consent** (art. 9(2)(a)). Saving needs `consent: true`
   (`dietary_consent_required`); the consent text says what the data is
   for and who sees it. The person gives it from the consent age of their
   clubs' country packs (`ageRules.consentAge`, 13 in SE and NO, the
   strictest when several); a guardian who acts for the child
   (`act_on_behalf`, parents and legal guardians) below it
   (`dietary_consent_age` otherwise), and may withdraw it until the adult
   age, as for other consents (ADR 0041). An unknown birth date counts as
   an adult. Withdrawing the consent deletes the row. *Consequence:* a
   teenager from 13 without a login of their own has no one who can record
   their needs until they get one (the parent invites them, P1.10b).
4. **Sealed.** The choices, the severe allergies and the note are one
   JSON value encrypted with the global data key. The AAD names the row
   (`person_dietary_needs:<row id>`), not the person as first proposed, so
   that merging duplicate people (which moves the row) keeps it readable.
   Only the API decrypts, after the checks in 5. The history trigger
   redacts the column (`redact => ARRAY['sealed']`); audit events carry no
   values.
5. **Who sees them** (the API checks before decrypting; RLS on the table
   is the outer fence: the person, the family and, in a club's
   transaction, its members):
   - the person, and guardians with `act_on_behalf` or `see_medical`
     (the latter read only);
   - holders of `group.dietary.read` (group scope; template roles head
     coach, assistant coach and team manager; the group's owners and those
     of its parents) for the group's participating members;
   - an event's organisers (`event.manage`) for the people with a place
     (confirmed or offered one), only when the event serves food
     (`events.serves_food`, off by default; `event_serves_no_food`).

   There is no club-wide list, and club managers get none unless they lead
   or own the group. Teammates never see them. Protected members are
   counted in the totals but named only to those the person presenter
   shows them to.
6. **Never** in notices, emails, push, logs, calendar feeds, chat or the
   general member export. The two exports (a group's list, an event's
   kitchen list) need MFA, are audited (`dietary.exported`), name the
   choices in the caller's language and contain no personal identity
   numbers.
7. **Retention.** Deleted a year after the person's last club membership
   ended (`dietary:retention`, daily, in batches), at once on erasure
   (`privacy.erase_person`) and on withdrawal. Included in the person's
   data export (`dietaryNeeds`).

**Consequences.** Leaders and organisers get the counts without asking
each family; the data is collected once, with a clear purpose and
consent, and disappears when the person leaves. Field encryption is
required: without `ENCRYPTION_MASTER_KEYS` saving answers 503
(`encryption_unavailable`). Copying the needs into an event's sign-up
answers, the yearly "Stämmer det fortfarande?" question and menus are out
of scope (P3.4).
