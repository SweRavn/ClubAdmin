// SPDX-License-Identifier: AGPL-3.0-only
// "Mina utlägg" and "Nytt utlägg" in the app (P3.9): the claims with those
// waiting first, drives claimed per group, "Fota kvitto" opening the camera
// at once, and a new claim put in the outbox with its photo.
import { withFallback } from "@laganda/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import MyExpensesScreen from "../app/(app)/expenses/index.tsx";
import NewExpenseScreen from "../app/(app)/expenses/new.tsx";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const mockOutbox = jest.fn<void, [unknown]>();
const mockClaim = jest.fn<void, [unknown]>();
const mockPush = jest.fn<void, [string]>();
const mockCamera = jest.fn(() =>
  Promise.resolve({ canceled: false, assets: [{ uri: "file:///x.jpg", width: 10, height: 10 }] }),
);
let mockParams: Record<string, string> = {};
let mockPending: unknown[] = [];
let mockProjects: { id: string; name: string }[] | undefined;
jest.mock("expo-router", () => {
  const Stack = Object.assign(() => null, { Screen: () => null });
  return {
    Stack,
    router: { push: (to: string) => mockPush(to), back: jest.fn() },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => undefined,
  };
});
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchCameraAsync: () => mockCamera(),
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({ personId: "me" }) }));
jest.mock("../api/cash-desk-receipts.ts", () => ({
  prepareReceipt: () => Promise.resolve("file:///kept.jpg"),
  discardReceipt: jest.fn(),
}));
jest.mock("../api/outbox.ts", () => ({
  useOutbox: () => mockOutbox,
  usePendingWrites: () => mockPending,
}));
jest.mock("../api/queries.ts", () => ({
  useMyClubs: () => ({ data: { clubs: [{ club: { id: CLUB, name: "SVK" } }] } }),
  useMyWards: () => ({ data: { wards: [] } }),
  useMyGroups: () => ({
    data: { groups: [{ group: { id: GROUP, name: "F2017", clubId: CLUB } }], wards: [] },
  }),
}));
jest.mock("../api/expenses.ts", () => ({
  useMyExpenseClaims: () => ({
    data: {
      pages: [
        {
          items: [
            {
              id: "paid",
              clubId: CLUB,
              clubName: "SVK",
              groupName: null,
              status: "paid",
              paidOn: "2026-11-20",
              amountMinor: 18_000,
              currency: "SEK",
              createdAt: "2026-11-02T10:00:00Z",
              decidedBy: null,
              lines: [],
              receipts: [],
            },
          ],
        },
      ],
    },
    dataUpdatedAt: Date.now(),
  }),
  useClaimable: () => ({
    data: {
      currency: "SEK",
      mileageRate: 250,
      categories: [{ id: "material", names: { sv: "Material" } }],
      projects: mockProjects,
      drives: [
        {
          offerId: "drive",
          activityTitle: "Kalmarby IF",
          direction: "out",
          distanceKm: 76,
          groupIds: [GROUP],
        },
        {
          offerId: "unknown",
          activityTitle: "Cup",
          direction: "out",
          distanceKm: null,
          groupIds: [GROUP],
        },
      ],
    },
  }),
  useClaimMileage: () => ({ mutate: mockClaim, isSuccess: false, isPending: false, error: null }),
  useClaimReceipt: () => ({ mutate: jest.fn(), isPending: false, error: null }),
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (node: ReactNode) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      {node}
    </IntlProvider>
  </SafeAreaProvider>
);

describe("Mina utlägg", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockPending = [];
    mockProjects = undefined;
  });

  it("lists what waits and what is paid, and claims the drives with a distance", () => {
    mockPending = [
      {
        kind: "purchaseClaim",
        key: "k",
        currency: "SEK",
        receipts: [],
        lines: [{ description: "Koner", amountMinor: 12_000 }],
      },
    ];
    render(wrap(<MyExpensesScreen />));
    expect(screen.getByTestId("claim-pending")).toBeTruthy();
    expect(screen.getByTestId("claim-status-paid")).toBeTruthy();
    expect(screen.getByText(/25,00.*per mil/)).toBeTruthy();
    fireEvent.press(screen.getByTestId(`claim-drives-${GROUP}`));
    expect(mockClaim).toHaveBeenCalledWith({ clubId: CLUB, groupId: GROUP, offerIds: ["drive"] });
    fireEvent.press(screen.getByTestId("expense-photo"));
    expect(mockPush).toHaveBeenCalledWith(`/expenses/new?clubId=${CLUB}&camera=1`);
  });

  it("opens the camera first and puts the claim in the outbox", async () => {
    mockParams = { clubId: CLUB, camera: "1" };
    render(wrap(<NewExpenseScreen />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCamera).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("expense-receipts")).toBeTruthy();
    fireEvent.press(screen.getByTestId("expense-send"));
    expect(mockOutbox).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-expense-text-0"), "Koner");
    fireEvent.changeText(screen.getByTestId("field-expense-amount-0"), "120");
    fireEvent.press(screen.getByTestId("expense-category-0-material"));
    fireEvent.press(screen.getByTestId("expense-send"));
    expect(mockOutbox.mock.calls[0]?.[0]).toMatchObject({
      kind: "purchaseClaim",
      clubId: CLUB,
      groupId: GROUP,
      receipts: ["file:///kept.jpg"],
      lines: [{ description: "Koner", amountMinor: 12_000, categoryId: "material" }],
    });
    // The phone's cache from before the club's projects: nothing is asked.
    expect(mockOutbox.mock.calls[0]?.[0]).not.toHaveProperty("projectId");
  });

  it("asks for the project, by name, only in a club that has any", () => {
    mockParams = { clubId: CLUB };
    const { rerender } = render(wrap(<NewExpenseScreen />));
    expect(screen.queryByTestId("expense-project-none")).toBeNull();
    mockProjects = [{ id: "cup", name: "Vårcupen" }];
    rerender(wrap(<NewExpenseScreen />));
    fireEvent.press(screen.getByTestId("expense-project-cup"));
    fireEvent.changeText(screen.getByTestId("field-expense-text-0"), "Koner");
    fireEvent.changeText(screen.getByTestId("field-expense-amount-0"), "120");
    fireEvent.press(screen.getByTestId("expense-category-0-material"));
    fireEvent.changeText(screen.getByTestId("field-expense-explanation"), "Borta");
    fireEvent.press(screen.getByTestId("expense-send"));
    expect(mockOutbox.mock.calls[0]?.[0]).toMatchObject({ projectId: "cup" });
  });
});
