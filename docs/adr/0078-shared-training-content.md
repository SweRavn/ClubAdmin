# 0078 — Shared training content: snapshots with a licence, never a window into another club

**Status:** Accepted (2026-12-24, P3.13). The licences were decided
2026-11-30 and "video only as links" 2026-12-24; the points
marked _chosen here_ were confirmed the same day. Part A (the club's own library) is built;
nothing is shared outside a club yet. Builds on ADR 0023 (global tables), ADR 0061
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
   pictures**. Within the club the ordinary rules apply. Consents to photo
   publication (ADR 0041) are not used here: they are per club and can be
   withdrawn, which a CC licence cannot.
9. **Videos are links** (decided). `https` only; the host's name is shown; it
   opens outside the product with no referrer. The service never fetches the
   address, a title or a thumbnail, and embeds nothing.
10. **Checked after sharing, not before** (_chosen here_). Unlike applets,
    a training plan does nothing by itself, so it is visible at once. Anyone
    who can read a shared item can report it, also without an account on the
    public pages. Operators (`ops.shared_content.review`) can hide an item or
    a club's right to share, with a reason that both the club and the
    reporter get (the EU Digital Services Act asks for notice, decision and
    reasons). A daily limit per club stops floods.
11. **The author leaves, the content stays.** Items belong to the club. The
    creator is kept as a person ID, seen only in the club through the
    presenter, and is cleared at erasure. Snapshots contain no person ID.
    When a club is deleted its snapshots under CC stay with the club's name as
    credit; view-only ones are removed.

**Consequences.**

- The global tables get RLS through an `app.can_read_shared_training(...)`
  helper, as the applets' catalogue. Public pages read through one function
  that returns only `public` rows.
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
