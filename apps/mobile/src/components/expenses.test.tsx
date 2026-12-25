// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims in the app (P3.9): what a new claim still needs, one waiting
// in the outbox, a claim's lines and receipts, and "Köp loss" with the price
// on each choice, sent as shown.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ComponentProps, ReactNode } from "react";
import { IntlProvider } from "use-intl";

import { MyDutiesSections } from "./duties.tsx";
import { GroupBuyouts } from "./duty-buyouts.tsx";
import { claimErrors, ClaimLines, ClaimReceipts, PendingClaimRow } from "./expenses.tsx";

const mockBuy = jest.fn<void, [unknown, unknown]>();
const mockMark = jest.fn<void, [unknown, unknown]>();
let mockGroup: unknown = null;
const mockPush = jest.fn();
const mockDownload = jest.fn<void, [unknown, unknown]>();
jest.mock("expo-crypto", () => ({ randomUUID: () => "0199d2a0-0000-4000-8000-000000000001" }));
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to) as unknown },
  useFocusEffect: () => undefined,
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));
jest.mock("../api/queries.ts", () => ({
  useScope: () => ["me", "self"],
  data: (x: unknown) => x,
  useAnswerDutySwap: () => ({ mutate: jest.fn(), error: null, isPending: false }),
}));
jest.mock("../api/expenses.ts", () => ({
  useBuyOut: () => ({ mutate: mockBuy, reset: jest.fn(), error: null, isPending: false }),
  useCancelBuyout: () => ({ mutate: jest.fn(), error: null, isPending: false }),
  useGroupBuyouts: () => ({ data: mockGroup }),
  useMarkBuyout: () => ({ mutate: mockMark, reset: jest.fn(), error: null, isPending: false }),
  useClaimReceipt: () => ({ mutate: mockDownload, error: null, isPending: false }),
}));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);
/** Without the no-break spaces of formatted amounts. */
const plain = (value: unknown) => String(value).replace(/\u00a0/g, " ");

const claim = {
  id: "claim",
  clubId: "club",
  currency: "SEK",
  receiptStatus: "attached",
  explanation: null,
  lines: [
    {
      id: "line",
      kind: "purchase",
      spentOn: "2026-11-02",
      description: "Koner",
      quantity: 1,
      amountMinor: 12_000,
      categoryNames: { sv: "Material" },
    },
  ],
  receipts: [
    { documentId: "one", name: "kvitto.jpg", ready: true },
    { documentId: "two", name: "kvitto.jpg", ready: false },
  ],
} as unknown as ComponentProps<typeof ClaimLines>["claim"];

describe("expense claims in the app", () => {
  beforeEach(() => jest.clearAllMocks());

  it("a claim needs text, amount, category, a day, and a receipt or an explanation", () => {
    const line = { description: "Koner", amount: "120", spentOn: "2026-11-02", categoryId: "c" };
    expect(claimErrors({ lines: [line], receipts: 1, explanation: "" })).toEqual({});
    expect(claimErrors({ lines: [line], receipts: 0, explanation: "Borttappat" })).toEqual({});
    expect(
      claimErrors({
        lines: [line, { description: " ", amount: "x", spentOn: "", categoryId: "" }],
        receipts: 0,
        explanation: " ",
      }),
    ).toEqual({
      "text-1": "required",
      "amount-1": "invalid",
      "category-1": "required",
      "date-1": "invalid_date",
      explanation: "claim_receipt_needed",
    });
  });

  it("shows a purchase without kilometres and opens a checked receipt", () => {
    render(
      wrap(
        <>
          <ClaimLines claim={claim} />
          <ClaimReceipts claim={claim} />
        </>,
      ),
    );
    expect(screen.getByText(/Koner · Material/)).toBeTruthy();
    expect(screen.queryByText(/km/)).toBeNull();
    expect(screen.getAllByTestId("claim-receipt")).toHaveLength(1);
    expect(screen.getByTestId("claim-receipt-pending")).toBeTruthy();
    fireEvent.press(screen.getByTestId("claim-receipt"));
    expect(mockDownload.mock.calls[0]?.[0]).toEqual({
      clubId: "club",
      claimId: "claim",
      documentId: "one",
    });
  });

  it("shows a claim that waits for coverage with its amount and receipts", () => {
    render(
      wrap(
        <PendingClaimRow
          last
          claim={{
            currency: "SEK",
            receipts: ["file:///a.jpg"],
            lines: [
              { spentOn: "2026-11-02", description: "Koner", amountMinor: 12_000, categoryId: "c" },
            ],
          }}
        />,
      ),
    );
    expect(plain(screen.getByTestId("claim-pending").props.children)).toContain("Koner · 120");
    expect(screen.getByText(/1 kvitto laddas upp sedan/)).toBeTruthy();
  });
});

describe("buying out a shift", () => {
  beforeEach(() => jest.clearAllMocks());
  const quota = {
    groupId: "group",
    groupName: "F2017",
    seasonId: "season",
    player: { id: "elsa", displayName: "Elsa Lindqvist", protected: false },
    shiftsPerPlayer: 3,
    done: 1,
    planned: 0,
    boughtOut: 1,
    buyouts: [],
    buyout: { priceMinor: 25_000, currency: "SEK", untilDays: 2, sharesLeft: 2, shifts: [] },
  };
  const duties = (over: object) =>
    ({
      clubId: "club",
      quotas: [{ ...quota, ...over }],
      openShifts: [],
      swaps: [],
    }) as unknown as ComponentProps<typeof MyDutiesSections>["duties"];

  it("counts the bought-out share, and sends the amount shown", () => {
    render(wrap(<MyDutiesSections duties={duties({})} />));
    expect(screen.getByText(/1 friköpt/)).toBeTruthy();
    fireEvent.press(screen.getByTestId("duty-buyout-elsa"));
    fireEvent.press(screen.getByTestId("duty-buyout-choice-2"));
    fireEvent.press(screen.getByTestId("duty-buyout-confirm"));
    expect(mockBuy.mock.calls[0]?.[0]).toMatchObject({
      countsForPersonId: "elsa",
      shares: 2,
      amountMinor: 50_000,
      idempotencyKey: "0199d2a0-0000-4000-8000-000000000001",
    });
  });

  it("offers nothing without a price, and the payment of one not paid", () => {
    render(
      wrap(
        <MyDutiesSections
          duties={duties({
            buyout: null,
            buyouts: [
              {
                id: "b",
                status: "open",
                shares: 1,
                amountMinor: 25_000,
                currency: "SEK",
                paymentRequestId: "request",
              },
            ],
          })}
        />,
      ),
    );
    expect(screen.queryByTestId("duty-buyout-elsa")).toBeNull();
    fireEvent.press(screen.getByTestId("duty-buyout-pay"));
    expect(mockPush).toHaveBeenCalledWith("/payments/club/request");
  });

  it("shows the planners who bought out, and marks one paid by hand at the price", () => {
    const player = { id: "maja", displayName: "Maja Johansson", protected: false };
    mockGroup = {
      season: { id: "season", name: "2026/2027" },
      quota: {
        shiftsPerPlayer: 2,
        buyoutPriceMinor: 25_000,
        currency: "SEK",
        players: [
          { person: player, done: 0, planned: 1, boughtOut: 0 },
          { person: null, done: 0, planned: 0, boughtOut: 0 },
        ],
      },
      buyouts: [
        {
          id: "b",
          status: "open",
          source: "payment",
          shares: 1,
          amountMinor: 25_000,
          currency: "SEK",
          player,
        },
      ],
    };
    const view = render(wrap(<GroupBuyouts clubId="club" groupId="group" />));
    expect(screen.getByTestId("group-buyout-open")).toBeTruthy();
    expect(screen.getByTestId("group-buyout-cancel")).toBeTruthy();
    fireEvent.press(screen.getByTestId("buyout-mark-maja"));
    fireEvent.press(screen.getByTestId("buyout-received-bank"));
    fireEvent.press(screen.getByTestId("buyout-mark-confirm"));
    expect(mockMark.mock.calls[0]?.[0]).toMatchObject({
      countsForPersonId: "maja",
      shares: 1,
      amountMinor: 25_000,
      received: "bank",
    });
    view.unmount();
    // Without a quota there is nothing to show.
    mockGroup = { season: { id: "s", name: "s" }, quota: { shiftsPerPlayer: null }, buyouts: [] };
    render(wrap(<GroupBuyouts clubId="club" groupId="group" />));
    expect(screen.queryByTestId("group-buyouts")).toBeNull();
  });
});
