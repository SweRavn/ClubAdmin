// SPDX-License-Identifier: AGPL-3.0-only
import { cashDeskCategories } from "../cash-desks.ts";
import { addDays, type CountryPack, easterSunday, isoDate, personalIdFormat } from "../types.ts";
import { NO_ACCOUNTING } from "./accounting.ts";
import { parseFodselsnummer } from "./fodselsnummer.ts";
import { normalizeOrganisasjonsnummer } from "./organisasjonsnummer.ts";

export const NO: CountryPack = {
  code: "NO",
  accounting: NO_ACCOUNTING,
  cashDesks: {
    categories: cashDeskCategories({ cups: "7440", material: "6550", referees: "7430" }),
    exemptVatCode: "no.exempt",
  },
  invoicing: {
    reference: { kind: "kid", modulus: 10 },
    accountKinds: ["no_account", "iban"],
    defaultDueDays: 14,
    reminderSteps: [{ daysAfterDue: 14 }, { daysAfterDue: 28 }],
    // Inkassoforskriften: a reminder fee of 1/20 of the inkassosats (750 kr in 2026).
    maxReminderFeeMinor: 3800,
    exemptVatCode: "no.exempt",
    reminderFeeSource: "Inkassoforskriften § 1-1 (purregebyr, 1/20 av inkassosatsen)",
  },
  // GDPR consent age in Norway is 13 (personopplysningsloven § 5).
  ageRules: { consentAge: 13, ownAccountMinAge: 13, adultAge: 18, childSelfBookingAge: 13 },
  // February and August: the spring and autumn seasons start (P2.11).
  sizeCheck: { months: [2, 8], untilAge: 20 },
  normalizeOrganizationNumber: normalizeOrganisasjonsnummer,
  personalIdFormat: personalIdFormat(parseFodselsnummer),
  localeDefaults: { locale: "nb-NO", timeZone: "Europe/Oslo", currency: "NOK" },
  // Offentlige høytidsdager (helligdagsloven) and 1 and 17 May.
  // Norway's activity grants (lokale aktivitetsmidler) are shared out by
  // the municipality's sports council, not per session: no per-session rules.
  publicHolidays(year) {
    const easter = easterSunday(year);
    return [
      isoDate(year, 1, 1),
      addDays(easter, -3),
      addDays(easter, -2),
      addDays(easter, 0),
      addDays(easter, 1),
      isoDate(year, 5, 1),
      isoDate(year, 5, 17),
      addDays(easter, 39),
      addDays(easter, 49),
      addDays(easter, 50),
      isoDate(year, 12, 25),
      isoDate(year, 12, 26),
    ].sort();
  },
  // Skatteetaten 2026: skattefri kilometergodtgjørelse for bil, 3,50 kroner per km.
  mileageRate: { amountMinor: 350, per: "km", year: 2026 },
  // Allowed until the Norwegian rule is confirmed (ADR 0050 amendment); a
  // club may forbid it itself.
  dutyRules: { aloneWithChildren: "allowed" },
  // The watch catalogue (P3.19): Norges idrettsforbund publishes no feed;
  // its news page is read by the reviewed plugin no.nif.news.
  watchSources: [
    {
      key: "no.nif",
      kind: "plugin",
      name: {
        sv: "Norges idrottsförbund (Norge)",
        en: "Norwegian Confederation of Sports (NIF)",
        nb: "Norges idrettsforbund",
      },
      plugin: { key: "no.nif.news", source: "nyheter" },
    },
  ],
  agendaTemplates: [
    {
      // Norges idrettsforbunds lovnorm for idrettslag (årsmøte).
      key: "no.annual_meeting",
      meetingKind: "annual_meeting",
      name: "Årsmøte",
      items: [
        { title: "Godkjenne de stemmeberettigede" },
        { title: "Godkjenne innkallingen" },
        { title: "Godkjenne saklisten" },
        { title: "Godkjenne forretningsorden" },
        { title: "Velge dirigent, referent og to medlemmer til å underskrive protokollen" },
        { title: "Behandle idrettslagets årsberetning" },
        { title: "Behandle idrettslagets regnskap" },
        { title: "Behandle forslag og saker" },
        { title: "Fastsette medlemskontingent" },
        { title: "Vedta idrettslagets budsjett" },
        { title: "Behandle idrettslagets organisasjonsplan" },
        { title: "Valg" },
      ],
    },
    {
      key: "no.board_meeting",
      meetingKind: "board_meeting",
      name: "Styremøte",
      items: [
        { title: "Godkjenning av innkalling og saksliste" },
        { title: "Godkjenning av protokoll fra forrige møte" },
        { title: "Økonomi" },
        { title: "Orienteringssaker" },
        { title: "Vedtakssaker" },
        { title: "Eventuelt" },
        { title: "Neste møte" },
      ],
    },
  ],
  memberImport: { dateOrder: "dmy", sources: [] },
};
