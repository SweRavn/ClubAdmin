# 0049 — Documents, meetings with minutes, and signing in the app

**Status:** Accepted (decided 2026-11-12, before the Phase 2 document
prompts; builds on ADR 0011 and ADR 0037)

**Context.** Clubs keep files (forms, match schedules, policies) and
governing documents (statutes, minutes of the annual meeting and the
board). ADR 0037 decided how adopted documents set club settings; ADR 0011
how files are stored (S3-compatible storage, pre-signed URLs, ClamAV before
a file is visible). Boards and committees meet, need a notice, an agenda and
minutes that are approved ("justerade"). Electronic signatures come in three
levels under eIDAS (EU 910/2014, amended by 2024/1183): simple (SES),
advanced (AdES, e.g. BankID, Freja eID+) and qualified (QES). Swedish
non-profit associations (ideella föreningar) have no statute prescribing the
form of minutes or their approval: the club's statutes and practice decide;
the advanced-signature requirements for board minutes concern limited
companies and economic associations. EU Digital Identity Wallets are to
offer free qualified signatures for non-professional use.

**Decision.**

1. **Two kinds of documents on one base, files first.**
   - **A. File archive:** files in folders, at club or group level. Group
     leaders create their group's folders themselves. A new version of a
     file keeps the earlier ones (history, downloadable).
   - **B. Governing documents (ADR 0037):** series (statutes, annual
     meeting minutes, board minutes, policies, the club's own), written in
     the app in Markdown with marked settings, draft → adopted (date,
     meeting, effective date) → superseded; an adopted version is locked
     (changes mean adopting a new one); a scanned signed PDF may be
     attached.
2. **Who sees what: an audience list** on a folder or document, as events
   have audiences. Each entry is one of: the whole club (members **and their
   guardians**), a group (optionally only some roles in it, e.g. the
   leaders), a club role, or **public** (both kinds; any number of public
   documents, shown on the club's public pages when they come, Phase 3).
   A club that wants an "access group" (e.g. the office) makes a group of
   kind `other` without activities: there is no separate mechanism.
3. **Boards and committees are ordinary groups**, as little special as
   possible (decision 1–2): kinds `board` and `committee` already exist;
   members are added by hand, adjunct members and others included; no
   membership derived from club roles and no required group. Calendar,
   notices, answers, channels and documents work as in every group.
   Automatic additions (e.g. from the board roles) may come later as bots or
   scripts on top. The annual meeting is not a group: a club-wide meeting.
4. **Meetings with structured minutes.**
   - A meeting is an activity of kind `meeting` in the group (or the club
     for the annual meeting): calendar, notice (call-up), answers and car
     pools come with it; the agenda and its papers belong to the meeting.
   - **Agenda items** are rows (number, title, presenter, papers, time),
     from a template (the country pack's or the club's: "Mötets öppnande",
     "Val av justerare", …). During the meeting each item has its own
     editable Markdown field; **decisions** are checked per item with their
     text (which may mark settings, ADR 0037); action items get an assignee
     and a date (tasks, ADR 0052).
   - **The minutes are assembled** from the items into one Markdown
     document (one § per item) in the series of the group (e.g. board
     minutes). Markdown stays the format of every text; the structure
     (items, decisions, actions) lives in tables around it.
4b. **Documents attached to notices.** Any activity or event (a meeting's
   agenda, a match's schedule, a cup's information) can have documents
   attached to its notice (call-up). The creator picks a document already
   in ClubAdmin or uploads one from the computer; an upload is stored in
   ClubAdmin too (the group's or club's folder for notices, through the
   same scanning as every file). Notices never carry files: email, push
   and the app send links to the documents in ClubAdmin, opened after
   login. Being invited lets a person read the documents attached to that
   notice (the attachment adds the notice's recipients to the document's
   audience for as long as it is attached); the creator sees which
   documents are attached and to whom they are thereby shown.
5. **Signing in the app (simple level, strong evidence).** Approving
   ("justera") and signing are done in ClubAdmin: a recent login with a
   second factor, the SHA-256 hash of exactly the version signed, a
   timestamp and an audit event; the signed version is locked and gets a
   signature page (PDF) whose hash shows any later change. Each signature
   records its level (`simple` now). **External providers are plugins**
   behind a `SignatureProvider` interface (as payment providers), for
   BankID, Freja and the EU wallet later, recording their level (AdES,
   QES). For now a club cannot require a level.
6. **Storage limits** at two levels: the operator sets a limit per
   installation or plan (entitlements, ADR 0012/P0.12); the club sets its
   own within it and may divide it per group. Default: 100 MB per club
   (decision 2026-11-12).
7. **Files**: type allow list, size limits, ClamAV before a file is
   visible, served from a separate domain as attachments (`security.md`).
   The same storage serves chat attachments later (ADR 0047, first revision
   text only).
8. **Kept until deleted**, attachments to notices too; an uploader may set
   a deletion date on a file, after which it is deleted automatically; an adopted governing document cannot be deleted,
   only archived (the club's record). Erasing a person does not rewrite
   adopted documents or signed minutes (stated in the privacy notice);
   mentions written with `@` render through `PersonPresenter` (protected
   identity); the editor warns about free-text names.
9. **Aggregation**: a "Dokument" tab per group and for the club, "Mina
   dokument" with what is new since the last visit, push when new minutes
   or statutes are adopted.
10. **Export**: all documents and files are part of the club's full export
    (open data).

**Consequences.** Documents, meetings and signing reuse groups, activities,
notices and audiences instead of new structures; boards stay flexible. In-app
signatures are simple signatures: enough for internal approval of minutes
in an association unless its statutes or a counterpart (a bank, a grant
giver) require more, which the plugins will cover; a lawyer should confirm
this before the hosted service relies on it. Order: the file archive and
audiences; then governing documents (ADR 0037); then meetings, agendas,
minutes and signing.

## As implemented (P2.2 part A, 2026-11-13)

- **Audiences** (`audiences`, `audience_entries`, migration 0042) are lists
  of entries: `club`, `group`, `group_roles` (role IDs of the group's
  roles), `club_role` (a club role's ID) and `public`. Roles are referred to
  by their IDs since P1.15 made them club-defined. Who an audience includes
  is decided in SQL (`app.audience_includes(audience, person)`), by the
  person's own index entries: their membership, group roles and club
  roles, and, for the club and group entries, as a guardian of someone
  included. **Guardians count when their link receives messages**
  (`receive_messages`): parents and legal guardians always, relatives and
  others when given that right. A group entry is the group's own members,
  not its child groups' (pick several groups for several teams), as group
  permissions are not inherited (P1.15 decision 13).
- **Folders** belong to the club or a group; a subfolder has its parent's
  group and inherits its audience unless it has its own (`audience_id`
  null; `app.folder_audience` walks up). A top-level folder always has one:
  by default the group, or the whole club. Folders nest at most five deep;
  names are unique among siblings.
- **Who manages:** `club.documents.manage` (club managers, secretaries)
  manages the club's folders and every group's; `group.documents.manage`
  (head coaches, assistant coaches, team managers) and owning the group
  manage the group's. The policies are `folder.*` and `document.*`; reading
  is the audience (checked by the resource loader) or managing. Acting for
  a ward reads as the ward and manages nothing.
- **Uploads** start at the folder (`POST …/folders/:folderId/uploads`, a
  new file) or the file (`POST …/documents/:documentId/versions`), not at
  one `documents/uploads` endpoint: the authorization of each is its
  folder's or file's. The link is a pre-signed PUT (15 minutes) of exactly
  the declared size and content type to
  `documents/<club_id>/<document_id>/<version_id>`; the client then
  confirms (`…/versions/:versionId/uploaded`). Types: PDF, Word, Excel,
  PowerPoint (old and new), OpenDocument, RTF, text, CSV, PNG, JPEG, GIF,
  WebP, HEIC; at most 25 MB per file.
- **Scanning** (worker, `documents:scan`): the file must be there, of its
  declared size, and start like its type (a renamed program is refused);
  then clamd (`CLAMAV_HOST`, INSTREAM). A clean version becomes the file's
  current one (the newest clean one); an infected or refused one is
  deleted from storage and never shown. Without `CLAMAV_HOST` files are
  not scanned outside production; production refuses to start without it.
  Abandoned uploads are marked failed after an hour (`documents:cleanup`).
- **Storage limit:** the club's versions (all kept versions, uploads in
  progress included) against the plan's `storage_gb` (billing on) or the
  installation's `DOCUMENTS_CLUB_LIMIT_MB` (default 100 MB); uploads take
  the club's lock, one at a time. The club's own limits and limits per
  group come with part B.
- **Downloads** are pre-signed GETs (5 minutes) on the storage's public
  endpoint with `Content-Disposition: attachment` (the UTF-8 name per RFC
  6266); downloads of files whose audience has neither the whole club nor
  public are audited (`document.downloaded`).
- **Deleting** a folder with content needs `?confirm=true`; folders and
  files keep their rows (history, audit) marked deleted, and the worker
  deletes the stored versions (`documents:delete_objects`).
- Part C adds the pages, seed and the budgets of the reads.

## As implemented (P2.2 part B, 2026-11-13)

- **Notices** (`notice_attachments`, migration 0043): those who manage an
  activity or event set its documents (`PUT /activities/:id/attachments`,
  `PUT /events/:id/attachments`) or upload one
  (`…/attachments/uploads`). Attaching a document widens who reads it, so
  the caller must read each newly attached one (its policy). Uploads go to
  the notices folder (`purpose = notices`, named in the club's language,
  e.g. "Kallelser") of the notice's first group, or of the club, created
  with that group's or the club's audience; the same scanning applies.
  `app.document_readable` adds to the audience the notice's readers while
  the document is attached: an activity's call-up (or, without one, its
  groups' members), a published event's groups (or the club), and their
  guardians whose link receives messages. Detaching never deletes. Those
  who manage the notice see to whom it shows the documents (groups, the
  club, or how many are called up; no names).
- **"Mina dokument"** (`GET /me/documents`): the newest visible files
  (`published_at`, set when a version becomes current) of the caller's
  and their wards' groups and of their clubs, that they read, keyset on
  the ID. `app.my_documents` reads each of the caller's clubs in turn
  (tenant RLS stays on) by the published indexes; a page may hold fewer
  files than asked when many are outside the caller's audiences. "New" is
  per club or group: published after the caller last looked there
  (`document_views`, `POST /clubs/:clubId/documents/seen`).
- **Storage limits** (`storage_quotas`, `GET|PUT /clubs/:clubId/storage`):
  the club's own limit within the operator's, and limits per group, each
  and together within the club's. Uploads check all three.
- **Deletion dates** (`documents.delete_after`, set with PATCH): a day
  after today. The worker's daily `documents:deletion_dates` tells the
  uploader a week before (`document.deletion_soon`) and deletes the file
  on the day (UTC), audited, its versions removed from storage.
- **Push for a new document** only when the uploader asks (`notify` on the
  upload): when the version becomes current, its audience's people (with
  guardians who receive messages, never the uploader) get
  `document.added` in the new category `documents`; the text names the
  group or club, never the file or folder (free text).
- **Public documents**: `GET /public/clubs/:slug/documents` and their
  download links, for the club's public pages (Phase 3): files whose
  audience (inherited down the folders) includes `public`.
- **Gap:** the club's full export (decision 10) does not exist yet (only
  the member register's and each person's own export); documents are to
  be part of it when it comes ([#24](https://github.com/SweRavn/ClubAdmin/issues/24)).

## As implemented (P2.2 part C, 2026-11-13)

- **Web.** "Dokument" in the club's menu (with `club.documents.read`) and
  a link on each group's page: top-level folders, a new folder (the club's
  for the whole club, a group's for the group), and for those who manage
  the club's archive its storage page (usage, the operator's limit, the
  club's and each group's limits). A folder shows its path, to whom it is
  shown (groups and roles by name, people never), subfolders and files; a
  file its versions with their scan state and downloads. Those who manage
  them upload (the web server sends the file to the presigned link; a
  failure is an error message, never an error page), rename, set a
  deletion date, change the audience ("as above", the whole club, the
  group's leaders, chosen groups and club roles, public) and delete (a
  folder with content only when asked). Downloads go through
  `/clubs/:clubId/documents/:id/download`, which redirects to the
  short-lived link. Opening a club's or group's documents marks them seen.
- **Activities and events** show their documents; those who manage them
  see to whom attaching shows them, pick from their own documents in the
  club ("Mina dokument") or upload one to the notices folder.
- **App.** "Mina dokument" from the home screen, a group's folders on the
  group screen, a folder screen, and the documents of an activity or an
  event; a file opens its current version in the browser through a
  short-lived link (the app keeps no files, except a coming
  concert's sheet music, ADR 0073 decision 11). Cache first as elsewhere;
  managing files happens on the web. A `document.added` notice opens
  "Mina dokument".
- **Seed** (`apps/api/src/seed/steps/documents.ts`) and request budgets for
  the read endpoints the apps call.

## As implemented (P2.4 part A, 2026-11-15)

- **Series are folders** (`document_folders.purpose = 'series'`,
  `series_kind`), top level only, of the club or a group; audiences, "Mina
  dokument" and the archive's listings work unchanged. The archive's own
  endpoints refuse files, subfolders and moves into a series
  (`folder_series`), and changes to governing documents
  (`document_governing`).
- **Governing documents** are Markdown versions in `document_versions`
  (`body`, no stored object; file name, size and SHA-256 describe the
  text). The draft (the newest version not adopted) is edited in place; an
  edit after an adoption starts a new draft. Readers see adopted versions
  only; a never-adopted draft is invisible to them.
- **Adoption** (`club.governing_documents.adopt`, MFA) names the draft
  version it adopts (a stale version is `governing_draft_changed`), the
  date (not in the future in the club's time zone), the effective date,
  optionally the meeting (an activity or an event of the club), and the
  documents it supersedes. The adoption data are stored on the version (not
  the document, as the prompt sketched), so each adopted version keeps its
  own date and meeting. A trigger locks an adopted version's text and
  adoption.
- **Settings markers** `{{setting key = value}}` (parsed only for governing
  documents, `settingMarkers` in the shared Markdown parser) must name a
  board setting (ADR 0037) with a readable value; adopting records them
  through `ClubPrivacyService.recordDecisionInTx` in the same transaction
  (the decision's body is required then), with `document_version_id`, and
  applies them when in effect. A key that is not a board setting, a value
  out of range or one key with two values is `governing_setting_invalid`.
- **Never deleted once adopted**: `DELETE` takes drafts only; adopted
  documents are superseded or archived (`document_adopted` otherwise), and a
  series with an adopted document is not deleted.
- The shared Markdown subset gains headings (`#` to `###`), and an
  underscore inside a word stays text (as in CommonMark).
- Meetings, minutes, tasks (part B) and signing, push on adoption and the
  web and app screens (part C) follow.

## As implemented (P2.4 part B, 2026-11-15)

- **Agendas** (`meeting_agenda_items`, migration 0046) belong to an
  activity (a board's meeting) or an event (the annual meeting), exactly
  one. The agenda is read with the activity or event (`activity.read`,
  `event.read`) and replaced as a whole by whoever may edit it
  (`activity.manage`, `event.manage`): items in order (kept by ID), their
  presenter (a member of the club), minutes (Markdown), decisions
  (`meeting_decisions`), papers (`agenda_item_documents`, read by the
  meeting's readers through `app.notice_reader`, as notices' documents)
  and action items. One editor at a time per meeting (an advisory lock).
  The paths follow the existing activity and event routes,
  `/activities/:activityId/agenda` and `/events/:eventId/agenda` (the
  club follows from the resource), not `/clubs/:clubId/...` as the prompt
  sketched.
- **Templates**: the country packs carry default agendas (SE: årsmöte
  after RF's normalstadgar, styrelsemöte; NO: årsmøte after NIF's
  lovnorm, styremøte); the club keeps its own (`agenda_templates`),
  replaced as a whole with `club.governing_documents.manage`. A client
  fills an agenda from a template by sending its items.
- **Minutes** (`POST .../minutes`) assemble one Markdown document of the
  items (a heading, one § per item with its minutes, decisions and action
  items) as a governing document in the series given the first time
  (`meeting_minutes` links the meeting to it); assembling again saves its
  draft, or a new draft after an adoption. The text never names people
  (ADR 0022): action items show their due date, the agenda shows who.
  Headings are the club's language (`minutes.*` messages).
- **Tasks** (ADR 0052): `tasks` (kind `action_item`, the meeting's group)
  and `task_assignments` (status `planned` | `done` | `missed`, who marked
  it). Removing an agenda item removes its action items. "Mina uppgifter"
  (`GET /me/tasks`, `app.my_tasks`) lists the caller's and their wards'
  assignments across clubs, open or closed, by day; the assignee marks one
  (`POST /me/task-assignments/:id/status`), and the meeting's editors set
  statuses on the agenda.
- Signing, push on adoption, the screens, seed and budgets follow in
  part C.

## As implemented (P2.4 part C, 2026-11-15)

- **Signing** (`document_signatures`, migration 0047): those who manage
  governing documents name a version's signers (members of the club, with
  a role: chair, secretary, adjuster, other; `PUT
  .../versions/:versionId/signers`); signed ones stay. A named signer signs
  with a recent login with a second factor (`@RequireMfa()`,
  `@RecentAuth(10)`): the signature records the provider (`in_app`), the
  level (`simple`), the time and the SHA-256 of exactly the version's text.
  A signed signature cannot change (a trigger), and a signed draft cannot
  be edited (`governing_signed`): a change is a new version, signed again.
  A draft's named signers read it before it is adopted.
- **`SignatureProvider`** (`@clubadmin/server-kit/signatures`) is the
  interface BankID, Freja and the EU wallet implement later; the in-app
  provider records simple signatures. A club cannot require a level yet.
- **The signature page**: when every signer has signed, the outbox event
  `document.signed` makes the worker render one PDF page with pdfkit (the
  document, the version, the hash, each signer with role, level and time;
  a protected signer without a name) and store it beside the version
  (`signature_page_object_key`); readers download it through a short-lived
  link.
- **Push**: adopting publishes `document.adopted`; its audience (but the
  one who recorded it) gets a notice of the type `document.adopted` in the
  category `documents`, a fixed text per series kind ("Nya stadgar har
  antagits i {club}", "Nytt protokoll i {group}"), never the document's
  name. Named signers get `document.signature_requested` at once.
- **Web**: "Styrdokument" (series and their documents, new series and
  drafts), a document's page (the text with its settings marked, the draft
  editor with a preview, adoption, signers, signing, the signature page,
  versions, archive and delete), a meeting's agenda page (the whole agenda
  in one form, templates, assembling the minutes), "Mina uppgifter", and
  "Väntar på min signatur" in "Mina dokument".
- **App**: "Mina uppgifter" (marking done), a governing document's screen
  (the text in force, or the draft for its signers) and "Väntar på min
  signatur" in "Mina dokument"; signing itself happens on the web, where
  the second factor is asked for. Push opens the document.
- **Seed**: IK Norrbacka's adopted statutes (with the retention of former
  members marked), last week's board meeting with minutes per item, a
  decision and Peter's action item, and its minutes signed by Göran (chair)
  and waiting for Peter (adjuster). Karin is the club's secretary.

## Amendment (P3.20, ADR 0069, 2026-12-17)

- **Audiences gain two entries**: `group_tree` (a group's members and those
  of every group below it) and `collection` (the members of a collection's
  groups and of the groups below them), with their guardians as for a
  `group` entry. A `group` entry is still the group's own members only.
  `app.audience_includes` checks the new entries in a function of its own
  (`app.audience_reaches`), from the person's memberships through
  `group_ancestors` and the collection's picks or rule.
- **"Mina dokument"** (`app.my_documents`) and the board take the groups
  above the person's groups and the collections that include them as
  candidates (`app.reach_groups_of`) when an audience of the club names
  them, so a section's or collection's files and announcements reach the
  members below it.
- A section's announcements reach the whole section by default
  (`group_tree`), a collection's its groups (`collection`); either may be
  narrowed to the group itself or some of its roles. A folder's audience
  may name either entry; folders, signing and meetings are otherwise
  unchanged.

## Amendment (P3.10, ADR 0076, 2026-12-24)
- **Documents the system makes.** `DocumentsService.storeGeneratedInTx`
  makes a file with a waiting version, in the storage limit from the start
  with the most it may take; the worker stores the PDF, records its real
  size and hash and publishes it. No upload, no virus scan of our own PDF.
  `createGeneratedFolderInTx` makes a folder for such files with an audience.
- **Keys on agenda items** (`budget`, `annual_report`): from the country
  packs' templates to the agenda, so that a paper finds its item whatever
  the club calls it (`paperItemsInTx`, `attachPapersInTx`).
