// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8): the default categories a club's desks start
// with. Each has an account of the pack's chart or a posting role and the
// pack's exempt VAT code; the treasurer may rename, add and deactivate
// categories, keepers only choose.

export interface CashDeskCategoryDefault {
  /** Stable within the pack (the seeded row keeps it). */
  key: string;
  kind: "income" | "cost";
  names: { sv: string; en: string; nb: string };
  /** An account of the pack's chart; none: the posting role's. */
  accountNumber?: string;
  role: "cash_desk_income" | "cash_desk_contributions" | "cash_desk_costs" | "duty_buyouts";
}

export interface CashDeskRules {
  categories: readonly CashDeskCategoryDefault[];
  /** The VAT code of the categories (outside VAT). */
  exemptVatCode: string;
}

/** The categories shared by the packs; the accounts are the packs' own. */
export function cashDeskCategories(accounts: {
  sales?: string;
  cups?: string;
  material?: string;
  referees?: string;
}): CashDeskCategoryDefault[] {
  const account = (n: string | undefined) => (n ? { accountNumber: n } : {});
  return [
    {
      key: "income.sales",
      kind: "income",
      names: { sv: "Försäljning och kiosk", en: "Sales and kiosk", nb: "Salg og kiosk" },
      role: "cash_desk_income",
    },
    {
      key: "income.cups",
      kind: "income",
      names: {
        sv: "Cuper och turneringar",
        en: "Cups and tournaments",
        nb: "Cuper og turneringer",
      },
      role: "cash_desk_income",
    },
    {
      key: "income.sponsors",
      kind: "income",
      names: { sv: "Sponsring och gåvor", en: "Sponsors and gifts", nb: "Sponsing og gaver" },
      role: "cash_desk_income",
    },
    {
      key: "income.contributions",
      kind: "income",
      names: { sv: "Lagbidrag", en: "Team contributions", nb: "Lagsbidrag" },
      role: "cash_desk_contributions",
    },
    {
      key: "income.other",
      kind: "income",
      names: { sv: "Övrigt", en: "Other", nb: "Annet" },
      role: "cash_desk_income",
    },
    {
      key: "cost.cups",
      kind: "cost",
      names: { sv: "Cuper och resor", en: "Cups and travel", nb: "Cuper og reiser" },
      ...account(accounts.cups),
      role: "cash_desk_costs",
    },
    {
      key: "cost.material",
      kind: "cost",
      names: { sv: "Material", en: "Equipment", nb: "Utstyr" },
      ...account(accounts.material),
      role: "cash_desk_costs",
    },
    {
      key: "cost.referees",
      kind: "cost",
      names: { sv: "Domare och avgifter", en: "Referees and fees", nb: "Dommere og avgifter" },
      ...account(accounts.referees),
      role: "cash_desk_costs",
    },
    {
      key: "cost.activities",
      kind: "cost",
      names: {
        sv: "Avslutning och aktiviteter",
        en: "End-of-season and activities",
        nb: "Avslutning og aktiviteter",
      },
      role: "cash_desk_costs",
    },
    {
      key: "cost.other",
      kind: "cost",
      names: { sv: "Övrigt", en: "Other", nb: "Annet" },
      role: "cash_desk_costs",
    },
    {
      key: "income.duty_buyouts",
      kind: "income",
      names: { sv: "Friköp av arbetspass", en: "Duties bought out", nb: "Frikjøp av dugnad" },
      role: "duty_buyouts",
    },
  ];
}
