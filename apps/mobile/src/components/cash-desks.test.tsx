// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks in the app (P3.8): amounts as typed, what a new entry
// still needs (a cost: a receipt or an explanation), an entry with its
// receipt mark, one waiting in the outbox, and a contribution's share.
import { withFallback } from "@laganda/i18n";
import { render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";

import type { CashDeskContribution, CashDeskEntry } from "../api/cash-desks.ts";
import {
  CashEntryRow,
  categoryLabel,
  entryErrors,
  parseAmountInput,
  PendingEntryRow,
  ShareRow,
  todayDate,
} from "./cash-desks.tsx";

jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const entry: CashDeskEntry = {
  id: "0192f7a0-0000-7000-8000-000000000001",
  deskId: "0192f7a0-0000-7000-8000-000000000002",
  number: 3,
  label: "L-3",
  date: "2026-11-02",
  kind: "cost",
  amountMinor: -240_000,
  currency: "SEK",
  categoryId: "0192f7a0-0000-7000-8000-000000000003",
  text: "Anmälan Vårcupen",
  payee: null,
  claimId: null,
  buyoutId: null,
  person: null as unknown as CashDeskEntry["person"],
  contributionId: null,
  receiptStatus: "attached",
  explanation: null,
  receipts: [],
  voucherId: null,
  project: null,
  reversesEntryId: null,
  reversedByEntryId: null,
  reversalReason: null,
  recordedBy: null as unknown as CashDeskEntry["recordedBy"],
  createdAt: "2026-11-02T10:00:00.000Z",
};

describe("cash desks in the app", () => {
  it("reads amounts as people type them", () => {
    expect(parseAmountInput("1 500")).toBe(150_000);
    expect(parseAmountInput("12,5")).toBe(1_250);
    expect(parseAmountInput("0")).toBeNull();
    expect(parseAmountInput("-5")).toBeNull();
    expect(parseAmountInput("tolv")).toBeNull();
  });

  it("gives today as a calendar date and a category in the app's language", () => {
    expect(todayDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
    expect(categoryLabel({ sv: "Cuper", en: "Cups", nb: "Cuper" }, "en")).toBe("Cups");
    expect(categoryLabel(null, "sv")).toBe("");
  });

  it("asks a cost for a receipt or an explanation, a deposit not", () => {
    const base = {
      kind: "cost" as const,
      amount: "240",
      categoryId: entry.categoryId ?? "",
      date: "2026-11-02",
      text: "Anmälan",
      receipts: 0,
      explanation: "",
    };
    expect(entryErrors(base)).toEqual({ explanation: "cash_desk_receipt_needed" });
    expect(entryErrors({ ...base, receipts: 1 })).toEqual({});
    expect(entryErrors({ ...base, explanation: "Kvittot kom bort" })).toEqual({});
    expect(entryErrors({ ...base, kind: "deposit" })).toEqual({});
    expect(entryErrors({ ...base, amount: "", categoryId: "", text: " ", receipts: 1 })).toEqual({
      amountMinor: "invalid",
      categoryId: "required",
      text: "required",
    });
  });

  it("shows an entry with its amount and receipt mark", () => {
    render(wrap(<CashEntryRow entry={entry} category="Cuper" last />));
    expect(screen.getByTestId("cash-entry-cost").props.children).toBe("Anmälan Vårcupen");
    expect(screen.getByTestId("cash-entry-receipt-attached")).toBeTruthy();
    expect(screen.getByText(/^L-3 · .+ · Utgift · Cuper$/)).toBeTruthy();
    render(wrap(<CashEntryRow entry={{ ...entry, receiptStatus: "missing" }} category="" last />));
    expect(screen.getByTestId("cash-entry-receipt-missing")).toBeTruthy();
  });

  it("shows an entry waiting in the outbox with its receipts", () => {
    render(
      wrap(
        <PendingEntryRow
          text="Domare"
          amountMinor={50_000}
          currency="SEK"
          kind="cost"
          receipts={1}
          last
        />,
      ),
    );
    expect(screen.getByTestId("cash-entry-pending").props.children).toBe("Domare");
    expect(screen.getByText(/1 kvitto laddas upp sedan/)).toBeTruthy();
  });

  it("shows a share's state and, for keepers, why it was cancelled", () => {
    const share: CashDeskContribution["shareList"][number] = {
      id: "0192f7a0-0000-7000-8000-000000000009",
      person: {
        id: "0192f7a0-0000-7000-8000-00000000000a",
        displayName: "Elsa",
        givenName: "Elsa",
        familyName: "Lind",
        protected: false,
      },
      status: "cancelled",
      paidAt: null,
      cancelledAt: "2026-11-03T10:00:00.000Z",
      cancellationReason: "Följer inte med",
    };
    render(wrap(<ShareRow share={share} last />));
    expect(screen.getByTestId("contribution-share-cancelled")).toBeTruthy();
    expect(screen.getByText("Anledning: Följer inte med")).toBeTruthy();
  });
});
