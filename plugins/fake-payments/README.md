# Fake payments — `dev.clubadmin.fake-payments`

A payment provider without money (P3.6,
[ADR 0064](../../docs/adr/0064-payments.md)) for development, the tests and
the demo. The API bundles it only outside production
(`apps/api/src/plugins.ts`), so a production installation never offers it.

- A payment is pending when started and paid at the first status check.
- A payer phone number ending in **13** is declined (`fake.declined`), so the
  failure path can be tried by hand and in the end-to-end tests.
- Refunds succeed up to the amount paid (`fake.refund_too_large` otherwise).
- Pending payments can be cancelled.

The attempts live in the plugin's state per club; the plugin calls no host
and gets no names.
