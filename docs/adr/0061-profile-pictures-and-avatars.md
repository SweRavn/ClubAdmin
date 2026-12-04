# 0061 — Profile pictures and avatars

**Status:** Accepted (2026-12-04, P3.3).

**Context.** Rosters, attendance, chats and car pools list people by name
only. A small picture helps a coach recognise a child on the first
training and a member find a teammate in a long list. Pictures are
personal data, show children and must never reveal a protected person to
someone who may not see their name. The maintainer confirmed the decisions
below on 2026-12-04, changing two of the prompt's proposals (4 and 7).

**Decision.**
1. **Two pictures, one shown.** Every uploaded picture is a row in
   `person_pictures` (`person_id`, `club_id` null for the common picture,
   `status`: uploading, processing, ready, failed). `people.picture_id` is
   the common picture; `club_profiles.picture_id` is the club's own
   picture of the member. In a club its own picture wins, then the common
   one, then the generated avatar. RLS: the person and their guardians;
   a club's own pictures also in that club's transactions.
2. **Processing on the server.** The client uploads (a pre-signed PUT of
   exactly the declared size, 15 minutes, JPEG, PNG or WebP, at most
   10 MB) to `uploads/pictures/<picture>` and then confirms. The worker's
   `pictures:process` checks size and magic bytes, scans with ClamAV (as
   documents, ADR 0049), decodes with **sharp** (Apache-2.0; its prebuilt
   libvips is LGPL-3.0, allowed on the server, never in `apps/mobile`)
   with a 50-megapixel limit, rotates by the EXIF orientation, crops to a
   centred square (`attention`) and writes WebP images of 64, 192 and 512
   px to `pictures/<picture>/<size>.webp`. Re-encoding carries no metadata
   over (no EXIF, location, comments or ICC profile). The upload is always
   deleted; a failed or infected one leaves nothing. A ready picture
   replaces the scope's earlier one (whose images go through
   `person.pictures.deleted` → `pictures:delete_objects`) unless a newer
   one is already shown. Abandoned uploads are failed after an hour and
   deleted after a week (`pictures:cleanup`); the bucket also expires
   `uploads/pictures/` after two days. Keys hold the picture's ID only, so
   merging duplicate people (which moves the rows) leaves them valid.
3. **The presenter carries the picture.** `PersonSummary.picture`
   (`{ id, small, medium, large }` or null; a new field, ADR 0029) is
   added by `PersonPresenter` after `PersonVisibility` decided who is
   shown. The picture ID comes with the person row
   (`PeopleService.summaries`), the club's rules (its own pictures, hidden
   ones, the children's setting) from Valkey like the protected set
   (`authz:pic:<club>`, invalidated by `club.pictures.changed`), so list
   endpoints read no new statements in the steady state. Links are
   pre-signed GETs signed locally at the start of the UTC day and valid
   for two days: the same URL all day (browser and app caches keep the
   image) and valid at least a day after it was handed out. The clients
   cache by the picture's `id`.
4. **Visibility follows the name.** Whoever may not see a person sees
   neither name nor picture. A protected person's picture is shown to
   whoever sees their name (the person, their guardians and the privileged
   viewers of ADR 0022). *Changed from the proposal*, which showed it only
   to the person and guardians: the maintainer judged that whoever may see
   the name may also see the face. Calendar feeds, emails, push
   notifications, exports and history views carry no pictures
   (`person_pictures` is never shown in history; the picture columns are
   hidden).
5. **Children.** Below the consent age (the strictest of the person's
   clubs' country packs) only a guardian who acts for the child sets or
   removes their picture (`picture_child_needs_guardian`). The club
   setting `hide_minor_pictures` (default off) shows a minor's picture
   (below the pack's `adultAge`) only to the child, their family, those
   who read the member register (`club.members.read`,
   `club.people.protected`), and the leaders and owners of the child's
   groups; other members see the avatar. It is a club managers' setting,
   not a board decision (P1.8a): a board setting would need the decision
   machinery redefined for a setting that only narrows who sees something.
6. **The generated avatar** is computed in the clients
   (`avatarFor(person)` in `packages/shared`): initials from the presented
   name, a background from a fixed palette of 12 colours chosen by a hash
   of the person's ID, each with at least 4.5:1 contrast with the white
   initials. Never derived from the name's meaning, gender or origin.
7. **Removal.** The person or a guardian removes a picture at once
   (`DELETE /people/:id/picture`): the rows go, the worker deletes the
   images. Leaders take a picture away in their club, with a reason from a
   fixed list (offensive, not a portrait, shows others): the club's own
   picture is deleted, the common one hidden in that club
   (`club_profiles.hidden_picture_id`; a new upload has a new ID and shows
   again). Two permissions: `club.people.pictures.remove` (club managers,
   registrars) for any member, and `group.people.pictures.remove` (head
   coach and team manager; group owners derive it) for the members of
   their group. *Changed from the proposal*, which had only the club
   permission. The person and their guardians are told why
   (`picture.removed`); the removal is audited (`person.picture.moderated`,
   IDs only). The proposal's 24-hour block on uploading the same picture
   again is not built: a member who does so is taken away again, and a
   content hash of the original would be one more piece of data to keep.
8. **Erasure.** `privacy.erase_person` deletes every picture of the
   person and queues their images' deletion through the outbox (the
   retention role may insert outbox events); the deletion ledger replays
   it after a restore.

9. **Clients.** The web posts the image to its own route, which puts it
   to the pre-signed link (forms work without client JavaScript, as the
   file archive's, ADR 0049). The app crops to a square and scales to at
   most 1024 px as JPEG on the phone (HEIC never leaves it) and caches
   images on disk by the picture's ID. Both show the avatar in rosters,
   attendance, members, call-ups, car pools, direct chats and the
   profile. The person profile says whether and how the viewer may take
   the picture away (`pictureRemoval`), so the clients do not work out
   the permissions.

**Consequences.** One table and one code path for both kinds of picture.
Lists cost no extra statements once the club's rules are cached; the first
request after a change reads them (two statements). A picture becomes
visible within a minute of the upload (the worker's queue). Clients must
fall back to the avatar whenever `picture` is null or missing, and handle a
link that fails (an image deleted since the list was loaded).
