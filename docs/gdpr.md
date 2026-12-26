# GDPR and privacy

## Roles

- **The club is the data controller** for its members' data.
- **The hosted-service operator is the data processor** (personuppgiftsbiträde).
  Every club accepts a data processing agreement (DPA) when it signs up; the list
  of sub-processors is public and clubs are notified of changes.
- **Self-hosting organisations** are controller (and their own processor).
- **Push notifications** (P1.7) go through Expo's push service (a
  sub-processor when the server sets `PUSH_PROVIDER=expo`): it receives
  the device's push token, a title and body without people's names
  (or only "New notification" with lock-screen text off), the notice's ID
  and a path with IDs. Without `PUSH_PROVIDER` nothing leaves the server.
- **App updates** (P3.17): the app asks the installation's own update server
  for updates, as part of the service. The question holds the platform, the
  app's version and the update it runs, nothing about the person, and neither
  it nor the address is logged. No other company is involved, so there is no
  sub-processor.
- **Breached passwords** (S.1, ADR 0005): when someone chooses a password,
  the server asks Have I Been Pwned (`api.pwnedpasswords.com`) for the
  known breached passwords whose hash starts with the same five characters.
  Hundreds of passwords share each start, the request comes from the server
  and names no person, so no personal data is disclosed and it is not a
  sub-processor. `PASSWORD_BREACH_CHECK=off` turns it off.
- **Abuse protection** (S.1, ADR 0018): requests to create a club, ask to
  join or use an invitation are counted per account and IP address for an
  hour, and on the hosted service club creations per email domain for a day
  (a keyed hash, never the domain). The counters live in Valkey and end by
  themselves. The puzzle a suspicious request must solve sets no cookie and
  involves no third party. Operators can list address ranges with an end
  date; ended entries are deleted.
- **Questions about personal data** (P3.31, ADR 0091): members and guardians
  ask on their privacy page, and people without an account on the club's public
  page. The club has one month from when the question came (the country pack's
  `dataProtection.answerMonths`); the data protection contact is reminded a
  week before, and the club managers too after the last day. Reminders say
  only that a question waits. The public form answers the same whoever has the
  address and never mails it by itself; the address and the texts are sealed
  with the club's key, and an answer goes by email to that address only. The
  contact must make sure who an outsider is before giving anything out.
- The person's global account data (login, preferences) is controlled by the
  operator; this is described in the platform privacy notice.

## Principles in the product

| Principle | How |
|---|---|
| Data minimisation | Only `given_name`, `family_name`, `birth_date` and one contact method required. Personal identity number only when the country pack needs it (e.g. LOK-stöd) and only visible with elevated rights. |
| Purpose limitation | Consents are per purpose (photo publication, streaming, sharing with federation, marketing). |
| Storage limitation | Retention rules per data category, configurable per club within legal limits, enforced by a nightly job. |
| Integrity & confidentiality | See `security.md`. |
| Accountability | Audit log, record of processing activities (ROPA) template generated per club. |
| Grant reporting through plugins (P2.7, ADR 0051) | The plugins are part of the service (the processor's code, reviewed and licence-checked, running in the API; no third party receives data unless a plugin declares a network host, and the bundled ones declare none). A plugin gets only the data fields its manifest declares, for the people and sessions of the report; the personal identity number only while a report is evaluated and only by plugins that declare it, never stored, logged or exported. "Takes part in an adapted group" is derived from the group, never health data about a person. Reports store person IDs and reason codes, never names; the web page names people through the presenter. Locking and every export are audited; the club downloads the file and sends it to the grant authority, a recipient by legal basis (protected people included without addresses). Integrations that submit for the club (none yet, [#22](https://github.com/SweRavn/Laganda/issues/22)) make the authority's system a recipient and are listed in the club's record of processing. |
| Billing of the service (P1.13, billing on only) | Billing data is about the club as a customer: no member data, no person IDs in `billing`. The invoice email and "reference" may identify a person: the form asks for an organisation address and a role; they are never logged and are kept as accounting records (legal obligation, Bokföringslagen, 7 years; `accounting_records`). Billing emails go to the invoice address; notices to club managers and treasurers, looked up when sending. Operators see clubs by name and country only. With card payments (part B) the payment provider (Stripe Payments Europe, Ireland; listed as sub-processor) receives the association's name, invoice email and card payment; webhook events are kept by ID only, 90 days. |

## Impact assessments

- Chat (Phase 2): [`dpia-chat.md`](dpia-chat.md) (children's safety in
  mixed environments, unlimited retention; ADR 0047).
- Public club pages (P3.11): [`dpia-public-pages.md`](dpia-public-pages.md)
  (children's names read by everyone; ADR 0077). A draft: the maintainer must
  approve its judgement before the hosted service turns the feature on.

## Legal bases (typical, club can adjust)

| Processing | Basis |
|---|---|
| Membership register, activities, attendance | Contract (membership) / legitimate interest |
| LOK-stöd and grant reporting | Legal obligation / legitimate interest (grant rules) |
| Background-check status | Legal obligation / legitimate interest; Art. 10 data → only metadata stored |
| Photos/video publication, streaming | Consent (guardian consent for children below consent age) |
| Newsletters to non-members | Consent |
| Clothing sizes and jersey numbers (P2.11) | Legitimate interest (kit for the club's activities); shown only to the person, their guardians, the team's leaders and the club's kit manager |
| Playing time and line-ups in matches (P3.22, ADR 0072) | Legitimate interest (the coach plans substitutions and gives everyone time to play); shown only to the team's coaches, never in notices, feeds or chat; a person's own export has their own minutes; the event log names a match's own rows, not people, and erasure empties the link. That a player left the pitch is kept, never why, except a red card. A club can turn it off |
| Details about a member in a group, and the part of the group they are in (P3.23, ADR 0073) | Legitimate interest (the group's leaders plan its activities); a number, a date, yes or no, or one of the choices the club has written, never free text; the form says not to ask about health or anything sensitive; each detail is read by the group or only by its leaders, as the club decides; in the person's own export; emptied on erasure |
| Badges a club has given a member (P3.23 C, ADR 0073) | Legitimate interest (the club shows what its members have learnt); the badge, the date and who gave it; read by the person, their guardians and their groups' leaders only, never public; in the person's own export; deleted when taken back, on erasure and when a former member's profile is purged |
| Names on a club's public page (P3.11, ADR 0077): players in squads, and contacts | Consent for a purpose of its own (`name_publication`, `contact_publication`), asked for after the board's decision; for children a full guardian's, from the consent age also the child's own, until the country pack's publication age; withdrawn by any of them, effective at the next request. Children by first name only, never with a birth year, a portrait or coming times and places; never a protected person. The page's teams, results and events name nobody (legitimate interest). No copy is stored |
| Who wrote an exercise or a session plan, and who uploaded its pictures (P3.13, ADR 0078) | Legitimate interest (the club's leaders know whom to ask); shown to the club's leaders through the usual rules for names, never outside the club; the editor says not to write children's names; what a person wrote is in their own export. On erasure the texts that were shown stay with the club without their author; drafts that only the author saw are deleted |
| Match reports, posts and news on a club's public page (P3.11 part B, ADR 0077): the text, who wrote it, who is written about and who is in its pictures | The text: legitimate interest (the club tells about its activities). A name, the writer's too, only with `name_publication`; a picture where somebody can be recognised only with `photo_publication` of everyone in it, asked for each picture, or after somebody who may publish has made sure that opponents and spectators agree. A child's post is read by an adult first; names typed by hand and contact details stop a post until somebody has read it; protected persons never, and nobody is told that this is why. Pictures lose their metadata and faces hidden in them are gone from every file. Anyone can report without an account: nothing about who did is stored. In the person's own export; erasure removes the writer, mentions and pictures of the person. DPIA: `dpia-public-pages.md` |
| Reports of shared training content, and an e-mail address for the answer (P3.13 part D, ADR 0078) | Legal obligation (art. 6(1)(c): notices, decisions and reasons under the Digital Services Act); the address is given freely, used for the one answer, and shown to nobody, not even the operators |
| Bookings of the club's premises by a person (P3.15, ADR 0079) | Contract, art. 6(1)(b): who rents, which space and when, the kind of use and a note the renter writes; the name and the kind of use are read only by the renter, those who decide and those who read the fees, everyone else sees only "Uthyrt"; the note only by the renter and those who decide; notices carry place and time, no names; in the person's own export; names and notes are removed on erasure, the time stays as let. Only adults rent. A group's booking names the group, not people |
| Coaches' notes at matches, spoken and written (P3.22, ADR 0072) | Legitimate interest (the coach plans training); read by the author, and by the team's coaches only when the author shares the note; the app says not to record anything about health when it records; encrypted on the phone and removed from it once sent, scanned before it can be played, no transcription; in the author's own export. A club can turn them off |
| Dietary choices and allergies (P3.4, ADR 0062) | Explicit consent (art. 9(2)(a): allergies are health data, halal and kosher can reveal religion), given by the person from the consent age, by a guardian who acts for a younger child; purpose: food at the clubs' activities. Sealed (field-level encryption); shown only to the person, their guardians (`act_on_behalf`, `see_medical`), the leaders of the person's groups and the organisers of an event that serves food; exports need MFA and are audited; never in notices, logs or the member export. Withdrawing the consent deletes it |
| Profile pictures (P3.3, ADR 0061) | Consent, given by uploading (a guardian for a child below the consent age) and withdrawn by removing the picture; shown only to those who see the person's name, never in feeds, emails, push, exports or history; metadata stripped by re-encoding on the server |
| Bookkeeping (P3.5, ADR 0063): vouchers, their counterparts and receipts | Legal obligation (art. 6(1)(c), Bokföringslagen, bokføringsloven) where the club must keep books, otherwise legitimate interest; shown only to holders of `club.accounting.read`, people through the presenter; counterparts never in SIE files, CSV reports, notices or logs; erasure keeps the records (art. 17(3)(b)) |
| Payments (P3.6, ADR 0064): payment requests, attempts, refunds and receipts | Legal obligation (Bokföringslagen, bokføringsloven: receipts are accounting records) and contract (paying for a place); seen by the payer, the person and their guardians, `club.payments.read`, and per registration (paid or not, no other amounts) by the event's organisers; the payer's phone number only passed to the provider for the call, never stored; the provider (the club's own Swish agreement) is the club's processor or a controller of its own; erasure keeps the records (art. 17(3)(b)); in the data export |
| Member fees (P3.7, ADR 0065): fee plans, exemptions, payers, invoices, credit notes, payments and reminders with their PDFs | Legal obligation (Bokföringslagen, bokføringsloven: invoices are accounting records) and contract (membership and training); seen by the payer, the people on the invoice and guardians who act for them, `club.fees.read`, and by the group's leaders as paid or not only, when the club turns that on; an exemption's reason (it may reveal financial hardship) only to `club.fees.manage`, never on an invoice or in an export; PDFs leave out protected people's names and a protected payer's address; emails and push carry no amounts in the subject or notice; erasure keeps the records (art. 17(3)(b)), and an open invoice blocks leaving and erasure; in the data export |
| Team cash desks (P3.8, ADR 0068): desks, entries with their receipts, contributions and each person's share, transfers and reconciliations | Legal obligation (art. 6(1)(c), Bokföringslagen, bokføringsloven: entries and receipts are accounting records) where the club must keep books, otherwise legitimate interest (the club accounting for its teams' money); paying a contribution is a contract like an event fee. Who has paid is data about a family's economy: seen by the payer, the person and their guardians, the desk's keepers and readers and `club.cash_desks.read`, never by other families; the families' summary has no names, receipts or per-person lines. A cancelled share's reason (it may reveal financial hardship) only to those who keep the desk, never in exports, notices or the data export (scrubbed from its history). Entries carry no names: a contribution's entry refers to the person by ID, a payee is an outside party; the CSV export has no names or person IDs. Receipts stay in the desk's receipt folder, never readable by the whole group; the app strips photo metadata (location) before uploading. Notices and push carry no amounts or names. Erasure keeps the records (art. 17(3)(b)); a contribution never blocks leaving or erasure, and a person who leaves has open shares cancelled; in the data export (`cashDeskContributions`, `cashDeskEntries`) |
| Expense claims and their payment (P3.9, ADR 0048): claims, lines, receipts or the reason one is missing, payout accounts and batches | Contract with the claimant (being paid back) and legal obligation (Bokföringslagen, bokføringsloven: receipts and payments are accounting records) where the club must keep books. A claim is seen by the claimant, those who attest it and those who pay; the account only by a payer in the payment file and list, every view audited, otherwise its last digits; receipts and claims kept as the club's books, the account deleted as in the retention table; all of it in the person's own export |
| Bought-out duties and fee credits (P3.9, ADR 0050 and 0065) | Contract (the family chooses to pay instead of taking a shift; what the club owes a payer). Seen by the payer, the player's guardians and those who plan the group's duties or keep the club's fees; notices carry no names or amounts; kept as the club's books |
| Automations (P3.18, ADR 0066): installed applets, their run log and the messages they send | The club's existing basis for each action (membership administration, ADR 0041): automations add no purpose and no data. Templates use only the trigger's variables, never health, dietary needs, background-check details, personal identity numbers or contact details; names are filled in when the message is read, through the presenter, and never stored; steps that would show a protected person to others are skipped; messages about a child go to the guardians as notices do; operators reviewing an applet see its manifest, never a club's data; the run log holds IDs and reason codes only and is kept 90 days |
| Messages from the operators to the clubs (P3.26 part C, ADR 0084): who got one, whether they opened it in the app and confirmed it | Legitimate interest (running and securing the service; telling the controllers of a personal data breach). The person sees their own; operators see counts and clubs, never who. No tracking in emails. News can be turned off; security messages to those who administer a club cannot. Kept 24 months. The managers' names, email addresses and phone numbers are also in an encrypted list in the vault, opened only by the operator with a private key when the service is down; people with a protected identity without details; it goes when the vault's runs expire (the retention and a month) |
| The operator console (P3.26, ADR 0084): who operates the service, what they did and why, numbers per club | Legitimate interest (running and securing the service). Operators see clubs by name and numbers, never members; the applicant's name shows with a request to start a club. An operator shows to the others by a short name of the installation's choice. The date a volunteer signed the confidentiality agreement is kept with the appointment. While an operator's invitation to become manager is open, it is noted that somebody who administers the club has opened the app since: never who or when, shown to operators as yes or no, and deleted with the invitation. What operators did is deleted with the audit log; the internal reason and the explanation to the club are to be written without names (the form says so) |
| Support cases (P3.26 part D, ADR 0084): what a club's managers write to the support, the answers, the operators' notes, the access given and what was opened | Legitimate interest (helping the clubs), and for what is read with access the operator is the club's processor, on its instruction and for the time it chose. The form asks for no names and no personal identity numbers; the page's content never follows, only its kind. Texts are encrypted. The club sees everything but the notes, which are part of what a person can ask for about themselves (not in "Download my data", which has the person's own messages: ask the operator). Access opens names, member numbers, status and groups, never protected people; each page opened is in the club's log. A volunteer signs the confidentiality agreement first. Cases close after 30 days without an answer and are deleted 24 months after that; erasing a person empties what they wrote |
| Who may change the app to the test server (S.4, ADR 0086): the person, a short name, why, from when to when, who gave it | Legitimate interest (testing the service with people who have agreed to). Adults only; the age is checked and not stored with the right. Operators see the short name and the reason, never the address or whether a refused address has an account; part of "Download my data" without who gave it; deleted when the person is erased. The test server itself holds made-up people, and the app sends it nothing about the person in production |
| Watches (P3.19, ADR 0067): followed sources, news items, read and handled marks | Legitimate interest (the club's information to its members); news items are public information about organisations, not personal data; the marks record who read or handled an item (IDs) for the club's board |
| Salary | Contract + legal obligation |

## Data subject rights (self-service)

- **Access / portability (Art. 15 and 20, P1.8b):** "Download my data" on
  `/me/privacy` (the app opens it): a ZIP with `data.json` (versioned
  schema, [docs/api/data-export.md](api/data-export.md)) and a
  self-contained `index.html` in the requester's language, for the person
  or a ward of a full guardian, ready within minutes (`privacy:export` in
  the API's job runner). It holds the person, the account and settings,
  push devices (never tokens), family links, the inbox of the last 90
  days, and per club the profile, memberships, groups, roles, employments,
  consents with the text agreed to, applications, waiting lists, answers,
  attendance, call-ups, event sign-ups (sealed answers decrypted into this
  file only), payment requests and payments, fee invoices, team cash desk
  contributions and the desks' entries of the person's payments
  (`cashDeskContributions`, `cashDeskEntries`; never a cancellation's
  reason, P3.8), invitations sent and the record history of the person's
  own rows. Other people are named only as the requester may see them. Not
  included: the clubs' notes (the README says to ask the club), other
  people's contact details, IP hashes, backups. Only the requester
  downloads it, with a recent login, through a five-minute link, for seven
  days; three requests a day.
- **Rectification:** person edits own profile; club managers edit club-specific data.
- **Erasure:** person can leave a club; leaving schedules deletion of club-specific
  data after the club's retention period (records required by law, e.g. accounting
  or grant reports, are kept in minimised form). Full account deletion anonymises
  the person everywhere: `people` row anonymised, messages kept as
  "deleted user" if the room requires history, otherwise deleted. The person's
  values are also scrubbed from the record history (the fact that a change
  happened is kept). The database function `privacy.erase_person` does this
  for the data that exists so far (people row: names emptied, birth date kept
  as the year, identity number, phone and address removed; login email
  replaced; club notes and emergency contacts; invitations; notifications
  and push devices, and the person removed from others' notices; record
  history)
  and records the person in the deletion ledger; it is idempotent, so it is
  run again for every ledger entry after a restore (ADR 0030). Since P1.8a
  it also clears join request, waiting-list and guardianship notes, the
  invitations sent to the person's address and open consents.
  Leaving a club yourself (P1.8a, ADR 0041) ends the membership, groups,
  pending requests, waiting places, coming event registrations and
  consents; it is refused while the person holds a club role, a leader
  function or a group ownership (step down first) or has unsettled invoices
  from the club (member fee invoices the person pays, P3.7). A team cash
  desk's contribution never blocks it: the open shares are cancelled (P3.8). "Remove my contact details now" purges the club's data at
  once. Former members are purged after the club's period and people
  without a login and without any relationship are erased after
  `ORPHAN_RETENTION_MONTHS` (worker `privacy:retention`, as
  `laganda_retention`).
  **Account deletion (Art. 17, P1.8b):** on `/me/privacy/delete` and in
  the app, after `ERASURE_GRACE_DAYS` (default 14) in which it can be
  cancelled; refused while the person (or a ward to be erased) holds a club
  role, a leader function or a group ownership anywhere, or owes a club
  invoices, each named with the club. The person chooses for each ward
  without a login whose only guardian with a login they are whether the
  ward is erased too. Then `privacy:erase` checks again, leaves every club,
  ends the guardianships, deletes export files, runs `privacy.erase_person`
  as `laganda_retention`, deletes the Zitadel user and revokes every
  session. It counts as done only when the Zitadel user is gone, and is tried
  again until then; the operator is alerted. A full guardian erases a ward without a login the same way; the
  other full guardians are told and may cancel. After a restore the ledger
  replay erases the person again.
- **Objection / consent withdrawal:** one click per consent; effects apply
  immediately (e.g. hidden from photo galleries and streams). Consents are
  given per purpose (photo, video, streaming, marketing, federation
  sharing, contact details to the team or the club), for the club's current
  text version, on `/me/privacy` and in the app (P1.8a). Legal basis:
  Art. 6(1)(a), Art. 8 for minors through the country pack's consent age.
- **Transparency:** each club has a privacy policy built from a versioned
  template and its settings; settings the board decides change only through
  a recorded decision, and the policy shows the decision each value rests
  on (P1.8a, ADR 0037). Members are told when it changes.
- Guardians exercise rights for children below the consent age; teenagers get
  increasing control as they approach adulthood (country pack rules).

**Governing documents and minutes (P2.4).** Adopted governing documents
and signed minutes are records of the club's decisions: erasure does not
rewrite their text or remove their signatures (the person's own record is
anonymised; the minutes never name people, as the agenda shows who does
what). The club's privacy notice says so.

## Retention defaults (Sweden, configurable)

| Data | Default |
|---|---|
| Former member's profile (retention: `former_member_profile`) | The club's `former_member_retention_months` after the last membership ended: default 24, between 6 and 120, decided by the club's board (P1.8a). Then contact details shared with the club, emergency contacts, the club's notes, consents and free text (notes on answers, join requests, waiting lists, sign-up answers) are cleared, also in the history; the member number, membership dates and type, groups and roles stay as facts for annual and grant reports (worker `privacy:retention`, `privacy.purge_former_member`). "Remove my contact details now" when leaving does the same at once |
| Answers and attendance (P1.5; retention: `attendance`) | The club's `attendance_retention_months` after the activity ended: at least 12 (the default), at most 120, a club setting (no page sets it yet; the club settings page will); a club that reports grants from its attendance sets it as long as the grant rules require (worker `attendance:retention`, [#18](https://github.com/SweRavn/Laganda/issues/18)). Record history keeps the deleted rows for its own period |
| Playing time and line-ups (P3.22; retention: `attendance`) | As attendance, by the same job: the minutes, the line-up events and the link to the person are deleted; the match's format, clock and score, which name nobody, stay |
| Notes at matches (P3.22) | 180 days after the match, then the note and its recording are deleted (worker `matches:notes_retention`, daily); at once when the author deletes it. No record history. An upload that never arrives is given up after 14 days |
| Event registrations (P1.6; retention: `event_registrations`) | As answers and attendance: the club's `attendance_retention_months` after the event ended (`attendance:retention`) |
| Answers to sensitive sign-up questions (health, allergies, medication; P1.6; retention: `sensitive_event_answers`) | 30 days after the event ended, then deleted (`app.purge_expired_event_data`); sealed with field-level encryption until then, shown only to organisers, the participant and guardians with `see_medical`, never in emails, logs or calendars |
| Accounting records: the service's invoices, credit notes, their lines and payments, the invoice PDFs (retention: `accounting_records`; `billing:retention`, yearly, billing on only) | 7 years after the end of the invoice's calendar year (Bokföringslagen); billing contact fields (invoice email, reference) are cleared when no records remain |
| Dietary choices and allergies (P3.4, ADR 0062; retention: `dietary:retention`) | A year after the person's last club membership ended, then deleted (daily); at once on erasure and when the consent is withdrawn. The history keeps only that they changed (the sealed value is redacted) |
| Clothing sizes (P2.11, ADR 0058; retention: `sizes:retention`) | A year after the person's last club membership ended, then deleted (daily); at once on erasure. The history keeps only that they changed, never the values |
| Profile pictures (P3.3, ADR 0061) | Until the person or a guardian removes them; the images at once (the worker), on erasure too. Uploads never completed are failed after an hour and deleted after a week; the bucket expires uploads after two days. A picture taken away by a leader in a club stays the person's common picture elsewhere |
| A club's logo (P3.11, P3.32) | Until the club removes or replaces it. It is the club's and not a person's, and can be read by everyone while the club's public page is on, otherwise by the people who have the club |
| Pictures in the training library (P3.13) | As long as an exercise has them; a day after no version has them they are deleted with their images. Uploads never saved in an exercise likewise; the bucket expires uploads after two days. Leaders' phones keep the pictures of the plans they open for at most 60 days, until logout. Pictures shared with other clubs (part C) are copies that stay with the shared version; whoever shares confirms that no person can be recognised in them |
| Reports of shared training content (P3.13 part D; retention: `shared_content_reports`) | 12 months after the decision, then deleted (worker `training:reports_retention`, daily). Who reported is never stored. An e-mail address given for an answer is removed when the answer is sent. No record history |
| The club's books (P3.5, ADR 0063; retention: `accounting:retention`, daily) | The country pack's period: in Sweden seven years after the end of the calendar year in which the fiscal year ended, in Norway five years after the fiscal year; then the whole year is deleted (vouchers, lines, attachments, opening balances, adoptions, reopenings), never a single voucher. Those who read the books are told 90 days before (in-app, no amounts) and may export the year as SIE; they cannot stop it. Kept on erasure. A receipt attached only to the deleted vouchers is deleted as a file (ADR 0049); one used elsewhere stays with its folder; an adoption's minutes and audit report stay. The record history keeps the deleted rows for its own period (2 years) |
| Payment requests, attempts, refunds and receipts (P3.6; retention: `payments:retention`, daily) | Seven years after the end of the calendar year in which the request ended (paid, cancelled or refunded); never while open, nor while a fee invoice or a team cash desk's share refers to it. Kept on erasure |
| Member fee invoices, credit notes, their lines, payments and reminders with their PDFs (P3.7; retention: `fees:retention`, daily) | Seven years after the end of the calendar year in which the invoice was settled (paid or credited; Bokföringslagen); never while open. Kept on erasure |
| Team cash desks (P3.8; retention: `accounting:retention`, daily): entries, receipts, contributions, shares, transfers and reconciliations | The country pack's accounting period, as the club's books: a day in one of the club's fiscal years follows that year, otherwise its calendar year (Sweden seven years after the end of the calendar year, Norway five years); then the rows dated through it are deleted, an entry a later entry reverses with that entry, open contributions never; a closed desk once nothing of it is left. The desk's receipts cannot be deleted through the documents module; retention deletes them as files with their entries (ADR 0049). Kept on erasure. The record history keeps the deleted rows for its own period |
| Club budgets (P3.10, ADR 0076; retention: `accounting:retention`, daily): amounts per group, no personal data but who made, proposed and recorded a version | As the books of their period (Sweden seven years after the end of the calendar year it ended in, Norway five years), then deleted with their papers unless a meeting's agenda has them; a draft when the club deletes it. Kept on erasure |
| Chat messages (retention: `chat_messages`, planned) | Until room deleted, or club rule (e.g. 2 years) |
| Grant reports (P2.7: a period's evaluation with person IDs and reason codes, the totals, who locked it; no names, no personal identity numbers) | Kept by the club as the documentation the grant rules require (LOK: the club keeps its basis for the application); a retention rule per scheme is planned (`grant_reports`). An erased person's ID stays in a report but no longer leads to a name. Locking and exports stay in the audit log |
| Background-check verification metadata (P2.8: type, country, issued, verified, by whom, how, until when; never the document, a picture, a code or a negative outcome; retention: `background_checks`) | Kept until someone with `club.background_checks.manage` deletes it (audited, no automatic deletion). Trygghet → Registerutdrag lists a record for deletion 12 months after the person last held a role that needs a check; a newer record supersedes the older one (kept until deleted as well). Erasure deletes a person's records and requests |
| Audit log (retention: `audit_log`) | `AUDIT_RETENTION_MONTHS` (an installation setting, default 24, at least 12), deleted in batches by age (worker `audit:retention`, P1.8a) |
| Audit stream (S.1: a copy of each audit event in a locked bucket at the backup provider: event, resource, club, actor and on-behalf-of IDs, action and time; no names, field names or IP hashes) | As long as the audit log (object lock for `AUDIT_RETENTION_MONTHS`), then the bucket's lifecycle rule. An erasure does not touch it: the IDs of an erased person point at nobody (ADR 0041) |
| Record history (retention: `record_history`) | 2 years (configurable); personal values scrubbed on erasure |
| Join requests (decided) and invitations that can no longer be used, with their acceptances (retention: `join_requests`) | 12 months after the last change (worker `joining:retention`, P1.1); pending requests and usable invitations stay |
| Waiting-list entries (closed: declined, expired, admitted, withdrawn, removed) (retention: `join_requests`) | 12 months after they closed (`decided_at`, else the last change; worker `joining:retention`, P1.10b). Open entries stay while the application is open. Legal basis: the application, steps before a membership at the data subject's request. Owners see the applicant's name, birth year, the fit with the group's birth years and gender category, the requester, the notes and the waiting time, never contact details of non-members; `owner_note` is never shown to the applicant but is part of "download my data" |
| Member register export files (P1.2; retention: `member_export_files`) | 24 hours (worker `members:expire_exports`; the bucket's lifecycle rule deletes `exports/` after two days as a backstop); only the requester can download them, through a pre-signed link valid five minutes |
| Member register export records (who, when, which columns and filter, row count; no values) | Kept as part of the audit trail, like the audit log |
| Member import files (P1.3b) | Deleted as soon as they are read (the bucket's lifecycle rule deletes `imports/` after two days as a backstop) |
| Member import staging rows (the file's values, personal identity numbers sealed; retention: `member_import_rows`) | Seven days after the import ends or is cancelled; an import left in review for seven days is cancelled (worker `members:purge_imports`). The import record (who, when, counts) is kept like the audit log |
| Emails from an import file | Never stored on people (ADR 0020): only in the invitations sent (guardian and own-login invitations, deleted with them) |
| Guardian and own-login invitations that were never accepted (P1.3; retention: `unaccepted_invitations`) | 12 months after they expired or were revoked (worker `joining:retention`); accepted ones stay as the record of the guardianship or login |
| Merges (`people_merges`) | The record and what was moved stay for the 30-day undo period, then as the record of the merge (audit trail) |
| Invitation email addresses | With the invitation (above); never logged, never in outbox or job payloads |
| "Download my data" files (P1.8b; retention: `data_export_files`) | Seven days after they are ready (worker `privacy:expire_exports`, hourly; the bucket's lifecycle rule deletes `data-exports/` after eight days as a backstop); only the requester downloads them, through a five-minute link |
| "Download my data" requests (IDs, status, size; retention: `data_export_requests`) | 12 months, as the record that an access request was answered (worker `privacy:retention`) |
| Account deletion and ward erasure requests (IDs, dates, status; retention: `erasure_requests`) | 24 months after they ended (worker `privacy:retention`); the deletion ledger keeps the fact of the erasure |
| Support cases with messages, notes and access given (P3.26 part D; retention: `support_cases`) | 24 months after the case was closed; the record history never has the texts; a case that waits 30 days for the club is closed first (worker `support_cases:retention`, daily). What was opened with access stays in the club's audit log for as long as the club keeps it |
| Rights to use the test server (S.4; retention: `test_server_users`) | 12 months after the right ended (worker `test_server:retention`, daily) |
| Notifications (P1.7): the inbox (retention: `notifications`) | 90 days after the notice was created (worker `notifications:retention`); texts hold no names (people are shown through the presenter when read) |
| Automations (P3.18): the run log (IDs, status and reason codes; retention: `automation_runs`) and the messages' texts (the club's own, variables unfilled) | 90 days after the run started (worker `automations:retention`; maintainer decision 5); runs still waiting for a later step are kept until they finish |
| Watches (P3.19): news items and the club's read and handled marks on them; feeds a club added | Items and their marks a year after the item was fetched; a club's own feed 30 days after no club follows it (worker `watches:retention`) |
| Requests for premises that never became bookings (P3.15; retention: `booking_requests`) | 12 months after the request's last time (worker `bookings:retention`) |
| Private renters' requests and bookings (P3.15; retention: `private_rentals`) | 24 months after the last time (worker `bookings:retention`); groups' bookings and blocked times stay as the hall's history |
| Reports of posts and pictures on a public page (P3.11; retention: `public_reports`) | 90 days after they came (worker `public_pages:retention`). Nothing about who reported is stored |
| Posts for a public page that never came out or were taken away, and pictures that are held back, reported or removed (P3.11; retention: `public_drafts`) | 30 days after the last change, or after the picture was held back; the files of a removed picture go at once (worker `public_pages:retention`). Uploads are deleted when they are processed (the bucket deletes `public-uploads/` after two days as a backstop) |
| Names and pictures of children in posts on a public page (P3.11; retention: `public_children`) | The club's `public_children_months` (12; 1 to 36) after the post was published: then not shown, and deleted by the worker (`public_pages:retention`); the text stays without the name |
| Notification deliveries (which channel, when, provider ticket; no texts or addresses; retention: `notification_deliveries`) | 30 days |
| Push devices (sealed Expo push token, platform; retention: `push_devices`) | Until logout, Expo reports the token unregistered, or 90 days after last use |
| People without a login and without any relationship (retention: `orphaned_people`) | Kept `ORPHAN_RETENTION_MONTHS` (an installation setting, default 36, at least 12) after their last relationship ended and every club purged them, in case a club or a guardian links them again; then erased (`privacy.erase_person`, worker `privacy:retention`). A new relationship clears the mark. Accounts with a login are never erased automatically (P1.8a) |
| Profile view log (P1.12: who opened whose profile, per club, viewer, viewed person and day, with a count; IDs, dates and counts only; retention: `profile_views`) | 24 months after the last view (worker `privacy:profile_views`, daily). Views of protected people are always logged, every view in a club that chose "log every profile view". Legal basis: the club's legitimate interest in securing its register (for protected people also the duty of care); members are told on the profile pages. When someone no longer has any relationship to a club (no membership, also of a ward, role, group function or employment), the club's rows stop naming them, as viewer or viewed (`privacy:anonymize_profile_views` and the daily catch-up); erasure does the same in every club |
| Anonymisation ledger (P1.12: person and club IDs of anonymisations, applied again after a restore like the deletion ledger and exported next to the backups; retention: `anonymization_ledger`) | 13 months, longer than any backup (worker `privacy:profile_views`) |
| Questions about personal data (P3.31, ADR 0091: `privacy_cases` and `privacy_case_messages`: kind, who asked or an outsider's sealed address, whom it is about, the last day, the sealed conversation and who at the club opened it; retention: `privacy_cases`) | 24 months after the case was closed (worker `privacy:cases`, daily); an answered case nobody writes in closes after 90 days. A copy of an answer waiting to be mailed goes when it is sent, at the latest after 14 days. Legal basis: the club's duty to answer (GDPR articles 12 to 21) |
| Payout accounts (P3.9: a member's own account for expense claims, per club, sealed with the club's key; retention: `payout_accounts`) | Until the person changes or deletes it, leaves the club with nothing left to be paid (worker `expenses:retention`, daily), is purged as a former member or erased. Payout batches keep the last digits and a keyed fingerprint |
| Calendar subscriptions (P1.11: owner, scope, label, the hash of the secret, last fetch; retention: `calendar_feeds`) | Until the owner removes or replaces them; a feed no calendar app fetched for 12 months is revoked and the owner told; revoked feeds are deleted 30 days later (worker `calendar:retention`). Only the SHA-256 hash of the secret is stored (redacted in the history); feed and answer-link paths are redacted from logs and traces. Feeds carry no attendee names, only the owner's own family by name (protected wards as initials) |
| Restorable club profiles (retention: `restorable_club_profiles`, planned) | Deferred from P1.8 |
| Backups (retention: `backups`) | ≤ 12 months, then destroyed (deletion ledger re-applied on restore; the ledger export next to the backups holds erased person IDs only) |
| File replica (S.1) | A deleted or replaced file is hidden at once and its locked version removed after `BACKUP_RETENTION_DAYS` (35); files deleted within days anyway (exports, import files, "download my data", unprocessed uploads) are never copied |

## Protected identity

People with protected personal data are hidden from other members, excluded
from public pages, photos and streams, have no stored postal address, and every
view of their profile is logged. See `domain-model.md` and ADR 0022.

The profile view log (P1.12) is personal data about the viewer and the viewed
person. Legal basis: the club's legitimate interest in securing its register
(for protected people also the duty of care). Members are told on the profile
pages when views are logged; the person and their full guardians can read who
opened their profile. Only IDs, dates and counts are stored, never what was
shown. Rows naming someone who left the club are anonymised (also again after a
restore, through the anonymisation ledger); retention in the table above.

## Children

- Default privacy settings for minors are the strictest: no public profile,
  no name in public pages or streams without guardian consent.
- Public pages (ADR 0077): children's squads only if the club allows it
  (default no), the team turns it on and each child's consent is complete;
  first names only; names and coming times are alternatives; never indexed.
- Safe communication rules (see `domain-model.md`).
- Streaming and photos of children require explicit consent per child; the
  stream UI shows which participants lack consent.
- Profile pictures (ADR 0061): below the consent age only a guardian who
  acts for the child sets or removes the child's picture. A club can show
  children's pictures only to the child, their family, the register's
  readers and their groups' leaders (`hide_minor_pictures`).

## Hosting location

Hosted service: all personal data processed and stored in the EU/EEA, using
EU-headquartered providers where feasible. No analytics trackers; first-party,
cookie-less, aggregated metrics only. No third-party ad networks.
