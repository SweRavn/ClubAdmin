// SPDX-License-Identifier: AGPL-3.0-only
// Budgets in the app (P3.10): amounts as typed, which lines were changed,
// and the follow-up's figures (unknown is a dash, never zero).
import { withFallback } from "@laganda/i18n";
import { render, screen } from "@testing-library/react-native";
import { IntlProvider } from "use-intl";

import type { BudgetFollowUp, GroupBudgetLines } from "../api/budgets.ts";
import { amountText, changedLines, FollowUpLines, typedAmount } from "./budgets.tsx";

jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));

const uuid = (n: number) => `0192f7a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const GROUP = uuid(1);
const item = (n: number, number: string, sv: string, kind: "income" | "cost") => ({
  accountId: uuid(n),
  categoryId: null,
  number,
  names: { sv, en: sv, nb: sv },
  kind,
});
const FEES = item(2, "3020", "Träningsavgifter", "income");
const CUPS = item(3, "4140", "Cuper", "cost");
const KIT = item(4, "5430", "Matchställ", "cost");
const line = (n: number, accountId: string, amountMinor: number, months: number[] | null) => ({
  id: uuid(n),
  groupId: GROUP,
  costCentreId: null,
  accountId,
  categoryId: null,
  amountMinor,
  months,
  locked: false,
});

const view: Pick<GroupBudgetLines, "items" | "lines"> = {
  items: [FEES, CUPS, KIT],
  lines: [
    line(10, FEES.accountId, 40_000, [10_000, 30_000]),
    line(11, CUPS.accountId, 5_000, null),
    // Another group's line is not this form's.
    { ...line(12, KIT.accountId, 9_000, null), groupId: uuid(9) },
  ],
};

describe("a team's lines", () => {
  it("reads and shows amounts as people type them", () => {
    expect(typedAmount("1 250,50")).toBe(125_050);
    expect(typedAmount(" ")).toBeNull();
    expect(typedAmount("tolv")).toBeUndefined();
    expect(amountText(125_050)).toBe("1250,50");
    expect(amountText(40_000)).toBe("400");
    expect(amountText(undefined)).toBe("");
  });

  it("sends only what changed; months keep their shares, an empty one is removed", () => {
    expect(
      changedLines(view, GROUP, {
        [FEES.accountId]: "800",
        [CUPS.accountId]: "",
        [KIT.accountId]: "90",
      }),
    ).toEqual({
      changes: [
        { accountId: FEES.accountId, amountMinor: 80_000, months: [20_000, 60_000] },
        { accountId: CUPS.accountId, amountMinor: null, months: null },
        { accountId: KIT.accountId, amountMinor: 9_000, months: null },
      ],
      invalid: [],
    });
    expect(changedLines(view, GROUP, { [FEES.accountId]: "400", [KIT.accountId]: "" })).toEqual({
      changes: [],
      invalid: [],
    });
    expect(changedLines(view, GROUP, { [FEES.accountId]: "x" }).invalid).toEqual([FEES.accountId]);
  });
});

it("shows outcome of budget, and a dash for what nobody knows", () => {
  const figures = (budgetMinor: number, outcomeMinor: number | null) => ({
    budgetMinor,
    outcomeMinor,
    differenceMinor: null,
    usedPercent: outcomeMinor === null ? null : 25,
    budgetToDateMinor: 0,
    outcomeToDateMinor: null,
    firstAdoptedMinor: null,
  });
  const followUp = {
    currency: "SEK",
    lines: [
      { ...figures(1_000_000, 250_000), item: FEES, kind: "income" },
      { ...figures(500_000, null), item: CUPS, kind: "cost" },
    ],
    totals: {
      income: figures(1_000_000, 250_000),
      cost: figures(500_000, null),
      result: figures(500_000, null),
    },
  } as unknown as BudgetFollowUp;
  render(
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      <FollowUpLines view={followUp} />
    </IntlProvider>,
  );
  expect(screen.getByText("3020 Träningsavgifter")).toBeTruthy();
  expect(screen.getAllByText(/^2\s500 av 10\s000$/)).toHaveLength(2);
  expect(screen.getAllByText(/^– av 5\s000$/).length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText("Använt: 25 %")).toBeTruthy();
});
