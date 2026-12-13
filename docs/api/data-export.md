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
  ClubAdmin, as the API would show them (ADR 0022). An ID without an entry
  in `people` is someone the requester cannot see.
- Clients ignore unknown keys and sections: later versions add, never
  remove or rename (`schemaVersion` changes only when they must).

### The platform's part

| Section | Rows |
|---|---|
| `person` | The person: name, birth date, gender, protected identity, phone, address; `personalIdentityNumber` (`country`, `value`) when stored |
| `account` | Login email, language, time zone, theme, notification settings (never the identity provider's subject or session handles) |
| `pushDevices` | Phones with notifications: service, platform, app variant, last used, turned off (never the token) |
| `calendarFeeds` | Calendar subscriptions (P1.11): scope, club and group, the chosen people, label, last fetched, revoked and why (never the secret or its hash) |
| `dietaryNeeds` | Dietary choices and allergies (P3.4): the choices, the allergies marked severe, the note, when the consent was given (decrypted for this file only) |
| `guardianships` | Family links where the subject is the guardian or the child: kind, rights, status, period, the decision at the adult age |
| `guardianInvitations` | Family invitations the subject sent (without the invited address) |
| `notifications` | The inbox of the last 90 days: type, category, what it is about, read |
| `dataExports` | Requests for the subject's data (also this one) |
| `erasureRequests` | Account deletion and erasure requests concerning the subject |
| `history` | Record history of the person row and the account (secrets, hashes and email addresses removed) |

### A club's part

| Section | Rows |
|---|---|
| `clubProfile` | Member number, fields shared with the club, emergency contacts, protected in the club (never the club's notes) |
| `memberships` | Status, type, period |
| `groupMemberships` | Group, function, period |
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
| `cashDeskContributions` | Team cash desk contributions (P3.8) asked of the subject: title, amount, due, the share's status, paid or cancelled (never a cancellation's reason; also removed from `history`) |
| `cashDeskEntries` | The cash desk's entries that refer to the subject (their payments of a contribution): desk, number, date, kind, amount, text |
| `invitationsSent` | Club invitations the subject sent (without addresses) |
| `history` | Record history of the rows above (the club's notes, addresses and secrets removed) |

## Not included

The clubs' internal notes on people (a club answers a full access request
itself), other people's contact details, the audit log's IP hashes, and
backups (they expire; ADR 0030), the club's books (vouchers are the
club's accounting records; the subject's payments, invoices and cash desk
entries are in the file above), and the reasons the club writes down for
an exemption from a fee or a cancelled cash desk share.

Not yet in the file, though their modules exist: chat messages, documents
the subject uploaded, clothing sizes and jersey numbers, profile pictures,
car pools, duty shifts, expense claims, background-check metadata, the
messages and tasks from automations
([#41](https://github.com/SweRavn/ClubAdmin/issues/41)). Until then a club
answers an access request for those itself.
