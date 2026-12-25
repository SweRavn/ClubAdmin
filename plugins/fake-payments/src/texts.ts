// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's texts in sv, en and nb.

type Texts = Record<string, string>;

const sv: Texts = {
  "fake.declined": "Betalningen nekades (testnummer som slutar på 13).",
  "fake.cancelled": "Betalningen avbröts.",
  "fake.unknown": "Okänd testbetalning.",
  "fake.amount": "Beloppet måste vara större än noll.",
  "fake.refund_too_large": "Återbetalningen är större än det som betalades.",
  "fake.payout_failed": "Utbetalningen gick inte igenom (testnummer som slutar på 13).",
};

const en: Texts = {
  "fake.declined": "The payment was declined (a test number ending in 13).",
  "fake.cancelled": "The payment was cancelled.",
  "fake.unknown": "Unknown test payment.",
  "fake.amount": "The amount must be greater than zero.",
  "fake.refund_too_large": "The refund is larger than what was paid.",
  "fake.payout_failed": "The payout did not go through (a test number ending in 13).",
};

const nb: Texts = {
  "fake.declined": "Betalingen ble avvist (testnummer som slutter på 13).",
  "fake.cancelled": "Betalingen ble avbrutt.",
  "fake.unknown": "Ukjent testbetaling.",
  "fake.amount": "Beløpet må være større enn null.",
  "fake.refund_too_large": "Tilbakebetalingen er større enn det som ble betalt.",
  "fake.payout_failed": "Utbetalingen gikk ikke gjennom (testnummer som slutter på 13).",
};

export const TEXTS = { sv, en, nb };
