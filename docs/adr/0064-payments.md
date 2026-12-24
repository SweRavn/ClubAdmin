# 0064 — Payments: the club's own agreement, providers as plugins, money posted to the books

**Status:** Accepted (2026-12-05, P3.6).

**Context.** Clubs collect money for cups, camps and fees with Swish
numbers on a whiteboard and a treasurer who matches bank lines against a
spreadsheet. P3.5 gave each club its own books (ADR 0063); P3.6 lets a
member pay inside ClubAdmin and has every payment and refund posted
without anyone typing it in. The maintainer decided on 2026-11-30 that
each club uses **its own** payment agreement (its Swish number and
certificate), so ClubAdmin never holds or passes on the clubs' money and
needs no licence as a payment institution. The scope is
`docs/prompts/P3.6-payments.md`.

**Decision.**
1. **Providers are plugins** with a `payments` capability (plugin API
   1.1.0, ADR 0051 amended below). The plugin speaks the provider's
   protocol; the host owns requests, payments, refunds, idempotency,
   permissions and the posting. Amounts always come from the host's
   records: a plugin reports what the provider says, and the host refuses
   a paid amount other than the request's. A plugin gets no names; the
   payer's phone number only when its manifest declares `payerPhone`, only
   for the call, never stored. Shipped: the Swish plugin (`se-swish`,
   Swish Commerce API v2 with mTLS) and a **fake provider**
   (`dev.clubadmin.fake-payments`, never in production: pending at the
   start, paid at the first status check, declined when the phone number
   ends in 13, refunds at once). Stripe Connect and Vipps come later on the
   same contract.
2. **Data** (migration 0071, all club-owned with RLS, history and
   `updated_at`): `payment_requests` (what is owed, by whom, for whom; the
   description snapshotted; one open request per purpose and resource),
   `payments` (attempts: at most one `pending` per request by a unique
   partial index, so a double click is refused; the provider's reference
   unique per club and provider), `payment_refunds` and
   `payment_receipt_series` (a gapless receipt number per club, taken when
   a payment is paid). `events.price_minor` and `events.currency` hold an
   event's fee.
3. **Event fees are the first use.** A registration that gets a place
   creates a request in the registration's transaction (the events
   module's fee handler); a place that ends, a removed fee or a cancelled
   event cancels the open request. **A changed price** updates open
   requests with no pending attempt; **paid requests never change**, and
   money goes back only by a treasurer's refund. Waiting-list entries owe
   nothing. A place is not lost for not paying.
4. **Callbacks are hints.** Swish callbacks are not signed. The public
   callback endpoint (`POST /api/v1/payments/callbacks/{token}`, the token
   random per payment and stored hashed, rate limited, always 204) only
   enqueues a refresh; the host then asks the provider with the club's
   certificate and applies the answer to the locked row, once. Nothing
   from a callback body is stored. `payments:refresh` (every minute) also
   asks about pending payments and refunds, so a lost callback delays,
   never loses, a payment; a payment pending too long is cancelled.
5. **Posting.** A paid payment posts through `accounting.post` (series B):
   bank against event fees with the cash method, against receivables with
   accrual (the request then posted the receivable). A refund posts the
   reverse. The books are optional: without them, or when the payment's
   currency is not the book currency (no conversion yet; the request uses
   the club's currency from its country pack), nothing is posted and
   nothing fails.
6. **Receipts** show the club and its organisation number, what was paid
   for, the amount, VAT as the country pack says for the purpose (event
   fees of a Swedish non-profit sports club are **exempt**), the date, the
   provider's reference and the receipt number, on "Mina betalningar" in
   the web and the app, and as a notice with a link (no amounts or names in
   push). PDF receipts come with invoices (P3.7).
7. **Who may do what.** Paying: the request's payer, a guardian with
   `act_on_behalf` for the person, or the person themselves.
   `club.payments.read` (treasurer, club manager) sees the club's
   payments; `club.payments.manage` (treasurer) refunds, with MFA. An
   organiser (`event.manage`) sees paid, pending and open per
   registration, no other amounts. Everything except one's own history is
   behind the `payments` entitlement (always on with billing off).
8. **Retention and erasure.** Requests, attempts, refunds and receipts
   are accounting records: kept seven years after the calendar year they
   ended in (`payments:retention`, daily), never while open. Erasure keeps
   them (art. 17(3)(b)); the data export lists one's requests and payments.

**Deviations from the prompt.**
- Routes are under the club (`/api/v1/clubs/{clubId}/payment-requests/…`,
  `/clubs/{clubId}/payments/…`, `/clubs/{clubId}/events/{eventId}/payments`)
  so every request opens a tenant transaction from the path, as all other
  club routes do. Status is read with `POST …/payments/{id}/refresh` (asks
  the provider when pending) and `GET …/payment-requests/{id}`.
- The fake provider is pending first and paid at the first status check
  (not "paid at once"), so the web and app follow a real pending phase.
- Swish's PEM certificate and key are uploaded as files on the plugin
  page (a password field strips newlines); `rootCa` is optional, for
  Swish's test environment, whose server certificate is not publicly
  trusted.

**Consequences.** A treasurer sees payments in the books without typing
them; the platform never holds the money. One provider agreement per club
is more set-up for each club (a Swish Handel agreement and a certificate
from the bank). Payments in another currency than the books are not
posted until currency conversion of payments is built.

## Amendment (P3.8, ADR 0068, 2026-12-12)

- **New purpose `cash_desk_contribution`** (`PAYMENT_PURPOSES`, the
  check constraint widened by migration 0078; clients ignore unknown
  purposes, ADR 0029): a person's share of a team cash desk's
  contribution. The cash desks module opens the requests with
  `openRequestsInTx` (one statement for every share), the description
  being the desk's name and the contribution's title, due at the end of
  the due date in the club's time zone, with the payer the family chose in
  `fee_payers` or none (any guardian who acts for the person, or the adult
  person, pays). Cancelling a share settles its request to zero with
  `settleRequestInTx`, refused while a payment is pending.
- **Its `PaymentPurposeHandler`** (`CashDesksService.registerWithPayments`)
  runs in the payment's transaction: `paid` writes the desk's
  `contribution` entry (once per payment), moves the balance, adds the
  amount to the money held for a desk kept outside the club's account,
  marks the share paid and posts bank against `cash_desk_contributions`
  in series B with the group's cost centre; `refunded` writes a reversal
  (once per refund) and posts the reverse. Refunds stay the treasurer's
  (`club.payments.manage`, MFA).
- The requests show on "Avgifter och betalningar" (web and app) as event
  fees do, titled after the desk, and are paid with `payment.pay`. They are
  not outstanding obligations: they never block leaving or erasure.

## Amendment (P3.9, 2026-12-24)

- **Purpose `duty_buyout`** (ADR 0050 as amended).
- **A purpose may refuse a refund** (`refunding` in its handler, before the
  provider is asked): an invoice's is refused when its kept credit has
  already paid another invoice.
- **PDF receipts (#32).** The worker renders one for each paid payment and
  each refund, in the payer's language, once
  (`payment_receipt_documents`), and the API gives a link valid for five
  minutes to those who may pay the request and to `club.payments.read`.
  Without object storage there is no PDF and the receipt in the app stays.
  The VAT line says exempt, or refers to the invoice that shows the VAT.
- Retention deletes a request's buy-out and receipts with it, but not while
  a cash desk entry refers to the buy-out.
