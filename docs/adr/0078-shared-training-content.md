# 0078 — Shared training content: snapshots with a licence, never a window into another club

**Status:** Accepted (2026-12-24, P3.13). The licences were decided
2026-11-30 and "video only as links" 2026-12-24; the points
marked _chosen here_ were confirmed the same day. All four parts are built: the
club's own library (A), plans on activities and series (B), sharing between
clubs (C), and public pages, reports and the operators' queue (D). Builds on ADR 0023 (global tables), ADR 0061
(processed pictures), ADR 0066 (the applet catalogue, the first content clubs
share) and ADR 0073 (tools).

**Context.** Coaches write exercises and session plans. Within the club they
should be found, reused and changed freely. Some want to share them with
other clubs or with everyone. ADR 0054 decided that templates never cross
clubs and that sharing "would need a separate decision on what crosses the
tenant boundary". This is that decision. Three things make it harder than
copying a row: row-level security, copyright, and pictures of children.

**Decision.**

1. **Two worlds, one direction.** A club's library is club-owned
   (`training_items`, `training_item_versions`, tenant RLS). Sharing outside
   the club **publishes a snapshot** to global tables (`shared_training_items`,
   `shared_training_versions`). Other clubs read only the snapshot. No query
   and no policy ever reaches into another club's library, and nothing that
   changes in the club leaks out before someone publishes again.
2. **Versions never change.** Saving creates a version; a published version is
   written once with a checksum. Activities, copies and session plans point at
   a version, so what the coach planned stays what the coach planned. A newer
   version is offered, never applied by itself (as applets, ADR 0066).
3. **Two levels outside the club:** `clubs` (everyone signed in on this
   installation) and `public` (also on the internet, with a page of its own).
   Sharing with chosen clubs only is left out (_chosen here_): a CC licence
   lets the receiver pass it on, so the limit would promise more than it keeps.
4. **Three licences, chosen per publication:** `cc-by-4.0` (default),
   `cc-by-sa-4.0`, `view-only`. The UI says it in plain words with a link to
   the licence. A Creative Commons licence **cannot be taken back**: the
   sharing step says so, and withdrawing stops new readers and copies but
   leaves copies already made. A later version may be published under another
   licence; the earlier version keeps its own.
5. **What each licence allows here.**

   | | Read | Attach to an activity | Copy and change | Share the changed copy |
   |---|---|---|---|---|
   | `cc-by-4.0` | yes | yes | yes | any of the three, credit kept |
   | `cc-by-sa-4.0` | yes | yes | yes | only `cc-by-sa-4.0`, credit kept |
   | `view-only` | yes | yes, as a link | no | no |

   The server enforces it (`licence_forbids_copy`,
   `licence_requires_share_alike`), not only the buttons. A view-only item
   attached to an activity is a reference; if it is withdrawn, the activity
   shows that it is gone.
6. **Credit is data, not free text.** A copy records what it came from:
   title, credit, licence, a link and "changed". The list follows later
   copies and is shown wherever the item is shown, printed or shared again.
   Nobody can remove a link in the chain. **The credit is the sharing club's
   name** (_chosen here_): the CC licences let the licensor name who is
   credited, the sharer accepts it when sharing, and no person's name crosses
   the tenant boundary past `PersonVisibility` (ADR 0022). People's own names
   can come later through the consent that public pages use (ADR 0077).
7. **A session plan is a collection.** It holds its exercises by version. Each
   exercise keeps its own licence and credit inside the plan, so a
   share-alike exercise does not decide the plan's licence. A plan can be
   shared only if every exercise in it can: the club's own are published with
   it, other clubs' must be CC-licensed.
8. **Rights and people.** The sharer confirms that the text and pictures are
   the club's to share and that **no person can be recognised in the
   pictures**. The second is asked for when the item, or an exercise of the
   club's own that is shared with it, has pictures; the API refuses to share
   without it (`training_share_pictures_unconfirmed`) and the audit event says
   that it was confirmed. Within the club the ordinary rules apply. Consents to photo
   publication (ADR 0041) are not used here: they are per club and can be
   withdrawn, which a CC licence cannot.
9. **Videos are links** (decided). `https` only; the host's name is shown; it
   opens outside the product with no referrer. The service never fetches the
   address, a title or a thumbnail, and embeds nothing.
10. **Checked after sharing, not before** (_chosen here_). Unlike applets,
    a training plan does nothing by itself, so it is visible at once. Anyone
    who can read a shared item can report it, also without an account on the
    public pages. Operators (`ops.shared_content.review`) can hide an item,
    with a reason that both the club and the reporter get (the EU Digital
    Services Act asks for notice, decision and reasons). Taking away a club's
    right to share is not built: its items are hidden one by one. A daily limit per club stops floods.
11. **The author leaves, the content stays.** Items belong to the club. The
    creator is kept as a person ID, seen only in the club through the
    presenter, and is cleared at erasure. Snapshots contain no person ID.
    A club row is never deleted today; should that change, snapshots under CC
    stay with the club's name as credit, and view-only ones are removed.

12. **Plans on activities and series** (part B). A plan is one to five
    versions in order, each with a note, on an activity
    (`activity_training_plans`) or on a series from a date
    (`series_training_plans`).
    - An activity shows its own plan, else the series' for its date. A row
      without a version says "no plan" here, so that one occasion, or a series
      from a date, can be without. Going back to the series' plan removes the
      activity's own rows.
    - A series' plan is never changed backwards: a change is from today or a
      later date, so what was planned for a training that has been held stays.
    - Editing an item changes no plan (decision 2). The plan says that a
      newer version exists, and a leader takes it with one tap.
    - "This and following" copies the plan to the new series and moves the
      later changes there, through `ActivityHooks.seriesSplitInTx`: the
      activities module knows nothing of plans, and other modules register
      their own hook the same way.
    - **Only leaders see a plan**: whoever manages the activities of one of
      its groups (`activity.training_plans.manage`), never on behalf of
      someone. No notice, calendar feed or member's view says that there is
      one. Choosing one's own draft shows it to the club's leaders, as showing
      a session does.
    - The app keeps the plans of the coming week and the pictures of today's
      and tomorrow's as files in its cache directory, at most 60 MB and 60
      days, wiped with the account's cache (as sheet music, ADR 0073).

13. **How sharing between clubs works** (part C).
    - A block of a session and a row of a plan has either a version of the
      club's own or a shared version, in a column each. Clients send and read
      one ID and need not know which.
    - Sharing a session shares each of its own exercises as a shared item of
      its own, under the session's licence, or `cc-by-sa-4.0` where the
      exercise builds on share-alike content. One that is free already keeps
      its licence. Taking the session back leaves its exercises shared; each
      is taken back for itself.
    - A view-only exercise may be used in a session within the club, as a
      reference. Such a session cannot be shared
      (`training_share_part_not_allowed`).
    - **What a withdrawn item leaves.** Versions under a Creative Commons
      licence stay readable for the plans, sessions and shared sessions that
      have them; nobody finds, copies or chooses them any more. A view-only
      version is gone, and the plan or the part says so. A hidden one is
      gone whatever its licence.
    - Sharing the same version under the same licence again offers it as it
      was, without a new version. An exercise that comes along in a session in
      an older version does not replace the newer one that is offered.
    - Pictures must have a text alternative and be ready. The worker copies
      them (`training:copy_pictures`), to a snapshot and from it to a copy.
    - Saving a copy marks its credits as changed.
    - A club can share 150 versions a day.
    - Who shared and withdrew something is in the club's audit log, not in the
      global tables.
    - The search over all clubs reads the newest 1,000 items at a time and
      says where to go on, since no index can serve it under row-level
      security. A page can be empty with more behind it.

14. **Public pages, reports and decisions** (part D).
    - `/training` lists what is shared with everyone and `/training/<slug>`
      shows one item. The slug is made from the title when the item is first
      shared publicly, ends with a part of its ID and never changes. The
      pages follow ADR 0077: no cookies, nothing from other sites, the
      browser's language. They read as an anonymous visitor under row-level
      security, and nothing is cached on the server, so that what is hidden is
      gone at once; a picture is checked at every request.
    - A session's own exercises get the session's reach, but one that is
      shared with everyone already stays so. A session with another club's
      exercise can be public only if that exercise is
      (`training_share_part_not_public`): that club chose how far it goes.
    - A report says what is wrong, in five kinds, with words if the reporter
      wants. **Who reports is never stored**, also when signed in; an e-mail
      address only when an answer is wanted, and it is removed when the answer
      is sent. Operators see that an answer is wanted, not the address.
      Nothing is hidden because it was reported. An item with 20 open reports
      takes no more; the sender is not told.
    - The operators' queue (`/ops/shared-content-reports`, as the review of
      applets) hides, keeps or shows again, always with a reason. A session's
      exercises can be hidden one by one. A decision answers every open
      report about the same item.
    - The club that shared gets a notice, to those who can share there. The
      item's page in the club says what kind of fault it was, the operator's
      reason and how to object (`OPERATOR_CONTACT_EMAIL`). The club keeps its
      own item, but cannot share it again while it is hidden. Shown again, an
      item gets the state it had.
    - Copies that other clubs made before are theirs and stay. What is wrong
      in them is reported only when they are shared.

**Consequences.**

- The global tables get RLS through an `app.can_read_shared_training(...)`
  helper, as the applets' catalogue. A visitor without an account reads only
  `public` rows, by the same policies.
- Pictures are copied at publication to keys of their own, so that deleting
  the club's original does not break others' pages, and the other way round.
- `docs/licensing.md` gets a section on users' content: it is not part of the
  program and the dependency allow list does not apply to it.
- The library is searched across the whole installation and needs its own
  indexes; it never joins a club's tables.

**Alternatives considered.**

- *A read policy that opens rows marked shared:* one wrong `WHERE` from a
  leak, and an edit would be public before anyone meant it.
- *CC BY-NC or BY-ND:* "non-commercial" is unclear for clubs with paid
  camps; no-derivatives is close to view-only. Decided 2026-11-30.
- *Review before listing, as applets:* the operator would be a bottleneck for
  harmless text.
