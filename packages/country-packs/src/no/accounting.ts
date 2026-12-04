// SPDX-License-Identifier: AGPL-3.0-only
// Norwegian bookkeeping rules (P3.5, ADR 0063). Bokføringsloven (2004):
// NOK as the book currency, the primary records kept five years after the
// end of the fiscal year (§ 13). NIF's model law for sports clubs: the
// annual meeting deals with and approves the accounts (regnskapet), which
// locks the year. Sports clubs over NIF's thresholds keep accrual
// accounts; accrual is the default.
//
// The chart is this project's own selection for sports clubs, numbered in
// the NS 4102 class structure (1 assets, 2 equity and liabilities, 3 income,
// 4 cost of goods, 5 wages, 6–7 other operating costs, 8 financial items)
// with our own names; a club with the standard imports its full plan.
import type { AccountingRules, ChartTemplateAccount } from "../accounting.ts";

const a = (
  number: string,
  kind: ChartTemplateAccount["kind"],
  nb: string,
  en: string,
  vatCode?: string,
): ChartTemplateAccount => ({ number, kind, names: { nb, en }, ...(vatCode ? { vatCode } : {}) });

const ACCOUNTS: readonly ChartTemplateAccount[] = [
  // 1 Eiendeler
  a("1250", "asset", "Inventar og idrettsutstyr", "Fixtures and sports equipment"),
  a("1460", "asset", "Lager av varer for salg", "Stock of goods for sale"),
  a("1500", "asset", "Fordringer på kunder", "Receivables from customers"),
  a("1530", "asset", "Fordringer på medlemmer", "Receivables from members"),
  a("1570", "asset", "Andre kortsiktige fordringer", "Other short-term receivables"),
  a("1580", "asset", "Momskompensasjon til gode", "VAT compensation receivable"),
  a("1700", "asset", "Kostnader betalt på forskudd", "Costs paid in advance"),
  a("1750", "asset", "Inntekter som ikke er mottatt", "Income earned, not yet received"),
  a("1900", "asset", "Kontantkasse", "Cash box"),
  a("1920", "asset", "Bankkonto for daglig drift", "Bank account, day-to-day"),
  a("1925", "asset", "Sparekonto", "Savings account"),
  a("1930", "asset", "Bankkonto i utenlandsk valuta", "Bank account in a foreign currency"),
  a("1950", "asset", "Konto for skattetrekk", "Tax withholding account"),
  // 2 Egenkapital og gjeld
  a("2050", "equity", "Opptjent egenkapital", "Earned equity"),
  a("2055", "equity", "Midler satt av til bestemte formål", "Funds set aside for set purposes"),
  a("2400", "liability", "Gjeld til leverandører", "Owed to suppliers"),
  a("2600", "liability", "Trukket skatt", "Tax withheld"),
  a("2700", "liability", "Utgående merverdiavgift, 25 %", "Output VAT, 25 %"),
  a("2701", "liability", "Utgående merverdiavgift, 15 %", "Output VAT, 15 %"),
  a("2702", "liability", "Utgående merverdiavgift, 12 %", "Output VAT, 12 %"),
  a("2710", "liability", "Inngående merverdiavgift", "Input VAT"),
  a("2740", "liability", "Merverdiavgift til oppgjør", "VAT to settle"),
  a("2770", "liability", "Arbeidsgiveravgift å betale", "Employer's contributions to pay"),
  a("2910", "liability", "Utlegg å betale tilbake", "Expense claims to repay"),
  a("2960", "liability", "Kostnader som ikke er betalt", "Costs incurred, not yet paid"),
  a("2965", "liability", "Avgifter betalt på forskudd", "Fees paid in advance"),
  a("2990", "liability", "Annen kortsiktig gjeld", "Other short-term liabilities"),
  // 3 Inntekter
  a("3000", "income", "Salg av klubbtøy og utstyr", "Sales of club kit and equipment", "no.out25"),
  a("3010", "income", "Salg i kiosk og kafé", "Kiosk and café sales", "no.out15"),
  a("3100", "income", "Medlemskontingent", "Membership fees"),
  a("3110", "income", "Treningsavgift", "Training fees"),
  a("3120", "income", "Avgifter for cuper og leirer", "Cup and camp fees"),
  a("3130", "income", "Billetter og inngang", "Tickets and admission"),
  a("3200", "income", "Sponsorer", "Sponsorship", "no.out25"),
  a("3210", "income", "Reklame", "Advertising", "no.out25"),
  a("3410", "income", "Tilskudd fra kommunen", "Municipal grants"),
  a("3420", "income", "Lokale aktivitetsmidler", "Local activity funds"),
  a("3430", "income", "Momskompensasjon", "VAT compensation"),
  a("3440", "income", "Tilskudd fra forbund og krets", "Grants from federations and districts"),
  a("3450", "income", "Spillemidler", "Gaming funds"),
  a("3460", "income", "Grasrotandelen", "Grassroots share"),
  a("3600", "income", "Utleie av lokaler og utstyr", "Rental of premises and equipment"),
  a("3900", "income", "Gaver", "Gifts"),
  a("3990", "income", "Andre inntekter", "Other income"),
  // 4 Varekostnad
  a("4000", "expense", "Varer for salg", "Goods for resale", "no.in25"),
  a("4010", "expense", "Varer til kiosk og kafé", "Kiosk and café goods", "no.in15"),
  // 5 Lønn
  a("5000", "expense", "Lønn til trenere og ansatte", "Salaries of coaches and staff"),
  a("5400", "expense", "Arbeidsgiveravgift", "Employer's contributions"),
  a("5900", "expense", "Andre personalkostnader", "Other staff costs"),
  // 6 Andre driftskostnader
  a("6000", "expense", "Avskrivning av inventar", "Depreciation of fixtures"),
  a("6300", "expense", "Leie av hall og bane", "Hall and pitch rent"),
  a("6340", "expense", "Strøm og oppvarming", "Electricity and heating"),
  a("6360", "expense", "Renhold", "Cleaning"),
  a("6540", "expense", "Inventar som ikke avskrives", "Small equipment"),
  a("6550", "expense", "Idrettsutstyr", "Sports gear"),
  a("6560", "expense", "Drakter og kamptøy", "Match kits"),
  a("6600", "expense", "Reparasjon og vedlikehold", "Repairs and maintenance"),
  a("6800", "expense", "Kontorrekvisita", "Office supplies"),
  a("6860", "expense", "Kurs og utdanning", "Courses and training"),
  a("6900", "expense", "Telefon og internett", "Phone and internet"),
  a("6940", "expense", "Porto", "Postage"),
  // 7 Andre driftskostnader
  a("7100", "expense", "Bilgodtgjørelse", "Mileage allowance"),
  a("7140", "expense", "Reiser", "Travel"),
  a("7150", "expense", "Mat og overnatting ved reiser", "Meals and lodging when travelling"),
  a("7300", "expense", "Markedsføring", "Marketing"),
  a("7320", "expense", "Premier og gaver", "Prizes and gifts"),
  a("7400", "expense", "Kontingenter til forbund og krets", "Fees to federations and districts"),
  a("7410", "expense", "Lisenser", "Licences"),
  a("7420", "expense", "Påmeldingsavgifter", "Entry fees"),
  a("7430", "expense", "Dommere", "Referees"),
  a("7440", "expense", "Cuper og leirer", "Cups and camps"),
  a("7500", "expense", "Forsikring", "Insurance"),
  a("7700", "expense", "Styre og årsmøte", "Board and annual meeting"),
  a("7710", "expense", "Revisjon", "Audit"),
  a("7770", "expense", "Bankgebyrer", "Bank charges"),
  a("7790", "expense", "Andre kostnader", "Other costs"),
  // 8 Finansposter
  a("8040", "income", "Renteinntekter", "Interest income"),
  a("8060", "income", "Kursgevinster i valuta", "Exchange gains"),
  a("8140", "expense", "Rentekostnader", "Interest costs"),
  a("8160", "expense", "Kurstap i valuta", "Exchange losses"),
  a("8800", "expense", "Årsresultat", "Result for the year"),
];

export const NO_ACCOUNTING: AccountingRules = {
  bookCurrencies: ["NOK"],
  defaultMethod: "accrual",
  lockRule: "adoption",
  retention: { years: 5, from: "fiscal_year_end" },
  series: [
    { code: "A", names: { nb: "Manuelle bilag", en: "Manual vouchers" } },
    { code: "B", names: { nb: "Betalinger", en: "Payments" } },
    { code: "C", names: { nb: "Avgifter og fakturaer", en: "Fees and invoices" } },
    { code: "D", names: { nb: "Utlegg", en: "Expense claims" } },
    { code: "K", names: { nb: "Kasse", en: "Cash desk" } },
    { code: "Y", names: { nb: "Årsavslutning", en: "Year-end closing" } },
  ],
  vatCodes: [
    {
      code: "no.out25",
      rate: 25,
      kind: "output",
      vatRole: "output_vat_25",
      names: { nb: "Utgående mva 25 %", en: "Output VAT 25 %" },
    },
    {
      code: "no.out15",
      rate: 15,
      kind: "output",
      vatRole: "output_vat_15",
      names: { nb: "Utgående mva 15 %", en: "Output VAT 15 %" },
    },
    {
      code: "no.out12",
      rate: 12,
      kind: "output",
      vatRole: "output_vat_12",
      names: { nb: "Utgående mva 12 %", en: "Output VAT 12 %" },
    },
    {
      code: "no.in25",
      rate: 25,
      kind: "input",
      vatRole: "input_vat",
      names: { nb: "Inngående mva 25 %", en: "Input VAT 25 %" },
    },
    {
      code: "no.in15",
      rate: 15,
      kind: "input",
      vatRole: "input_vat",
      names: { nb: "Inngående mva 15 %", en: "Input VAT 15 %" },
    },
    {
      code: "no.exempt",
      rate: 0,
      kind: "exempt",
      names: { nb: "Fritatt", en: "VAT exempt" },
    },
  ],
  reports: {
    incomeStatement: [
      { key: "income", names: { nb: "Driftsinntekter", en: "Operating income" }, prefixes: ["3"] },
      { key: "goods", names: { nb: "Varekostnad", en: "Cost of goods" }, prefixes: ["4"] },
      { key: "staff", names: { nb: "Lønnskostnad", en: "Staff costs" }, prefixes: ["5"] },
      { key: "depreciation", names: { nb: "Avskrivninger", en: "Depreciation" }, prefixes: ["60"] },
      {
        key: "other_operating",
        names: { nb: "Annen driftskostnad", en: "Other operating costs" },
        prefixes: ["61", "62", "63", "64", "65", "66", "67", "68", "69", "7"],
      },
      { key: "financial", names: { nb: "Finansposter", en: "Financial items" }, prefixes: ["8"] },
    ],
    balanceSheet: [
      {
        key: "fixed_assets",
        names: { nb: "Anleggsmidler", en: "Fixed assets" },
        prefixes: ["10", "11", "12", "13"],
        side: "assets",
      },
      {
        key: "current_assets",
        names: { nb: "Omløpsmidler", en: "Current assets" },
        prefixes: ["14", "15", "16", "17", "18", "19"],
        side: "assets",
      },
      {
        key: "equity",
        names: { nb: "Egenkapital", en: "Equity" },
        prefixes: ["20"],
        side: "equity_liabilities",
      },
      {
        key: "long_term",
        names: { nb: "Langsiktig gjeld", en: "Long-term liabilities" },
        prefixes: ["21", "22"],
        side: "equity_liabilities",
      },
      {
        key: "short_term",
        names: { nb: "Kortsiktig gjeld", en: "Short-term liabilities" },
        prefixes: ["23", "24", "25", "26", "27", "28", "29"],
        side: "equity_liabilities",
      },
    ],
  },
  charts: [
    {
      key: "no.sports_club",
      names: { nb: "Idrettslag", en: "Sports club" },
      accounts: ACCOUNTS,
      postingRoles: {
        cash: "1900",
        bank: "1920",
        receivables: "1530",
        payables: "2400",
        member_payables: "2910",
        prepaid_income: "2965",
        output_vat_25: "2700",
        output_vat_15: "2701",
        output_vat_12: "2702",
        input_vat: "2710",
        vat_settlement: "2740",
        retained_result: "2050",
        year_result: "2050",
        result_transfer: "8800",
        membership_fees: "3100",
        training_fees: "3110",
        event_fees: "3120",
        other_income: "3990",
        exchange_gain: "8060",
        exchange_loss: "8160",
        bank_charges: "7770",
        mileage: "7100",
        other_costs: "7790",
      },
    },
  ],
};
