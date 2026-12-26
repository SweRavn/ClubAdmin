# "Download my data": the file (schema version 1)

A person (or a full guardian, for a ward) requests the file on
`/me/privacy` or with `POST /api/v1/me/data-exports`; the API's job runner
writes it (`privacy:export`, ADR 0041) and the requester downloads it for
seven days with `GET /api/v1/me/data-exports/{exportId}/download` (a
pre-signed link valid five minutes; a recent login). The file is a ZIP
with two entries:

- `index.html`: the same data for people, in the requester's language,
  with a README (who is responsible for each part, what is not included,
  how to ask a club for more). Self-contained: no scripts, no external
  resources.
- `data.json`: the data for machines, described here.
- `files/`: the files the subject gave (issue #41): the profile pictures
  (`files/pictures/<pictureId>.webp`, a club's own under
  `files/<clubId>/pictures/`, the largest size) and the document versions
  they uploaded (`files/<clubId>/documents/<versionId>/<file name>`), as
  stored. A row's `file` names its path; `null` when there is none (a
  picture not ready, a document deleted or refused by the virus scan). A
  file the storage no longer has is left out.

## data.json

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-11-02T10:00:00.000Z",
  "locale": "sv",
  "subjectPersonId": "…",
  "requestedByPersonId": "…",
  "parts": [
    { "controller": "platform", "sections": { "person": [ … ], "account": [ … ] } },
    { "controller": "club", "clubId": "…", "clubName": "…", "sections": { "memberships": [ … ] } }
  ],
  "people": { "<personId>": { "name": "Anna Lindqvist", "protected": false } }
}
```

- `parts` lists the platform's part first, then one part per club the
  subject has or had a relationship with (membership, event sign-up or
  application). `controller` says who is responsible for the part under
  GDPR: the platform, or the club.
- Each section is an array of rows. Keys are camelCase forms of the
  database columns; times are ISO 8601 in UTC; dates are `YYYY-MM-DD`.
- People other than the subject appear as IDs (keys ending in `PersonId`,
  `PersonIds` or `WardIds`); `people` names those the requester may see in
  Laganda, as the API would show them (ADR 0022). An ID without an entry
  in `people` is someone the requester cannot see.
- Clients ignore unknown keys and sections: later versions add, never
  remove or rename (`schemaVersion` changes only when they must).

### The platform's part

| Section | Rows |
|---|---|
| `person` | The person: name, birth date, gender, protected identity, phone, address; `personalIdentityNumber` (`country`, `value`) when stored |
| `account` | Login email, language, time zone, theme, notification settings, car-pool defaults (never the identity provider's subject or session handles) |
| `pushDevices` | Phones with notifications: service, platform, app variant, last used, turned off (never the token) |
| `calendarFeeds` | Calendar subscriptions (P1.11): scope, club and group, the chosen people, label, last fetched, revoked and why (never the secret or its hash) |
| `supportMessages` | What the subject wrote to Laganda's support for the club (P3.26 part D): the case's subject, the text and when (decrypted for this file only). The support's answers and notes are not included |
| `dietaryNeeds` | Dietary choices and allergies (P3.4): the choices, the allergies marked severe, the note, when the consent was given (decrypted for this file only) |
| `clothingSizes` | Clothing sizes (P2.11): top, bottom, shoe, when and by whom confirmed |
| `pictures` | Common profile pictures (P3.3): status, type, size, who uploaded, `current` (the one shown), `file` |
| `guardianships` | Family links where the subject is the guardian or the child: kind, rights, status, period, the decision at the adult age |
| `guardianInvitations` | Family invitations the subject sent (without the invited address) |
| `notifications` | The inbox of the last 90 days: type, category, what it is about, read |
| `dataExports` | Requests for the subject's data (also this one) |
| `erasureRequests` | Account deletion and erasure requests concerning the subject |
| `history` | Record history of the person row, the account, the clothing sizes and the common pictures (secrets, hashes and email addresses removed) |

### A club's part

| Section | Rows |
|---|---|
| `clubProfile` | Member number, fields shared with the club, emergency contacts, protected in the club, the club's picture and a common picture taken away in the club (never the club's notes) |
| `memberships` | Status, type, period |
| `groupMemberships` | Group, function, jersey number (P2.11), the details the group's activity profile has about the member (`details`, P3.23), period |
| `roles` | Club roles and who gave them |
| `employments` | Employment in the club |
| `consents` | Purpose, text version, how and by whom given, withdrawn; `text`: the text agreed to, in the file's language |
| `joinRequests` | Applications, the person's message and the club's answer |
| `waitingLists` | Waiting-list places with the applicant's note (never the owner's) |
| `responses` | Answers to activities, with the activity's title and start |
| `attendance` | Attendance marks |
| `callUps` | Call-ups |
| `eventRegistrations` | Sign-ups with answers; `sensitiveAnswers` decrypted (only in this file) |
| `paymentRequests` | Payment requests (P3.6) for the subject or paid by them: purpose, event, payer, description, amount, due, status, paid or cancelled |
| `payments` | Payment attempts on those requests, or started by the subject: method, status, amount, receipt number, reference, paid, error code, the amount refunded (never the provider's callback token or the payer's phone number) |
| `feeInvoices` | Member fee invoices and credit notes (P3.7) the subject pays or is on: number, payer, dates, reference (OCR/KID), totals, paid, credited, reminder fee, status, a credit note's reason |
| `feeInvoiceLines` | The subject's lines on those invoices: plan, description, period, base, discounts, amount, VAT code, credited |
| `feeInvoiceReminders` | Reminders on invoices the subject pays: step, sent, new due date, balance, fee |
| `feePayers` | Who pays the subject's fees, or whose fees the subject pays, and who chose |
| `feeExemptions` | The subject's exemptions from fee plans: plan and period (never the reason, which only `club.fees.manage` sees; also removed from `history`) |
| `feeCredits` | What the club kept for them as a payer (P3.9): from a credit note or an overpayment, used by an invoice or refunded, what is left |
| `cashDeskContributions` | Team cash desk contributions (P3.8) asked of the subject: title, amount, due, the share's status, paid or cancelled (never a cancellation's reason; also removed from `history`) |
| `cashDeskEntries` | The cash desk's entries that refer to the subject (their payments of a contribution): desk, number, date, kind, amount, text |
| `pictures` | The club's own profile pictures of the subject (P3.3): status, type, size, who uploaded, `current`, `file` |
| `chatMessages` | Chat messages the subject wrote (P2.1), hidden ones too: chat, text, reply to, edited, hidden and by whom (`sender` or `moderator`, never the moderator), `earlierVersions` (the texts before each edit) |
| `documents` | Document versions the subject uploaded (P2.2): document, folder, version, file name, size, type, scan status, uploaded, deleted, `file` |
| `publicPosts` | Posts for the club's public page the subject wrote (P3.11): group, kind, title, text (mentioned people as `@{token}`), a change that waits, status, the message when returned, sent in, published |
| `publicAppearances` | Posts that mention the subject and pictures they are in (P3.11): `kind` (`mention`, `picture`), the post's title, group and status, the picture's text and whether it is shown |
| `documentSignatures` | Signatures asked of the subject (P2.4): document, version, role, who asked, level, provider, the signed SHA-256, signed |
| `carpoolOffers` | Cars the subject offered (P2.7c): activity, direction, seats, `seatsBooked`, departure place and time, distance, the driver's note |
| `carpoolBookings` | Seats booked for or by the subject: the car (driver, direction, activity), passenger, booked by, status, confirmed (by a guardian), cancelled |
| `dutyShifts` | Duty shifts (P2.6) the subject works or that count for them: type, title, group, time, source, status, bought out, marked |
| `dutyQuotas` | The quotas of the subject's groups per season and the subject's share: shifts per player, done, planned, bought out |
| `dutyBuyouts` | Duties bought out (P3.9) for the subject, or paid for or asked for by them: group, season, shares or the shift, amount, status, when paid |
| `dutySwaps` | Shift swaps the subject offered, asked for or took |
| `dutyUnavailability` | The days the subject cannot take a shift |
| `expenseClaims` | Expense claims (P2.5, P3.9) the subject made: kind (mileage, purchase), group (none: for the club), activity, amount, status, who it went to, the decision and its reason, exported, an explanation in place of a receipt, the receipts' file names, when paid |
| `expenseClaimLines` | Their lines: description, quantity and unit amount or the day bought, amount, VAT, the car pool offer |
| `expensePayouts` | How their claims were paid (P3.9): method, amount, the last digits of the account, status, date |
| `payoutAccount` | Their account for payouts in the club (P3.9): kind, number and holder in full, only in a file the person asked for themselves (otherwise the last digits) |
| `backgroundChecks` | Background-check verification metadata (P2.8): check type, issuing country, issued, verified, by whom and how, valid until, superseded or closed and why (the club never stores the certificate) |
| `backgroundCheckRequests` | Checks the club asked for: type, status, who asked, the check that came of it (never the plugin's reference; also removed from `history`) |
| `clubMessages` | "Från föreningen" (P3.18): the automations' messages about the subject or sent to them, as the reader got them (title and text in the file's language, the given name as the requester may see it), the documents attached |
| `tasks` | Tasks assigned to the subject (meetings' action items, automations' tasks), with their status, and the automations' tasks about the subject |
| `privacyCases` | Questions about personal data the subject asked (P3.31): kind, state, outcome, whom it was about, when it came and was closed, and the conversation (the club's answers without who wrote them). Only in a file the person asked for themselves |
| `invitationsSent` | Club invitations the subject sent (without addresses) |
| `history` | Record history of the rows above (the club's notes, addresses and secrets removed) |

## Not included

The clubs' internal notes on people (a club answers a full access request
itself), other people's contact details, the audit log's IP hashes, and
backups (they expire; ADR 0030), the club's books (vouchers are the
club's accounting records; the subject's payments, invoices and cash desk
entries are in the file above), and the reasons the club writes down for
an exemption from a fee or a cancelled cash desk share.

Also left out: chat reports and safeguarding cases (the club's
safeguarding record), who hid a message, the background-check service's
reference, other passengers on the subject's car, document versions others
uploaded, and records of the club's work that only name the subject as
the one who did it: watched news read or handled (P3.19), folders,
announcements, meetings and programmes created. Sections and collections
of groups (P3.20) hold no personal data beyond the group memberships
above.

Not yet in the file ([#45](https://github.com/SweRavn/Laganda/issues/45)):
which announcements the subject read and which documents they viewed,
their chat memberships, reactions and muted chats, and the events they
were invited to. Until then a club answers an access request for these
itself.
