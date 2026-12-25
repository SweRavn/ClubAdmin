// SPDX-License-Identifier: AGPL-3.0-only
// Groups, money and duties in the app (P3.2 part C): a shift's local times
// in the club's time zone, the planner's period, the administration
// entries the policies derive, the waiting list asking for a reason to go
// past the queue, and a rejection that needs a reason.
import { ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, renderHook, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { dutyPeriod } from "../api/group-admin.ts";
import ExpensesScreen from "../app/(app)/clubs/[clubId]/expenses.tsx";
import WaitlistScreen from "../app/(app)/waitlist/[groupId].tsx";
import { useAdminEntries } from "./admin-entries.ts";
import { shiftTimes } from "./duty-planner.tsx";

const CLUB = "0199a000-0000-7000-8001-000000000002";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const ENTRY = "0199a000-0000-7000-8099-000000000001";
const CLAIM = "0199a000-0000-7000-8099-000000000002";

let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const Stack = Object.assign(() => null, { Screen: () => null });
  return {
    Stack,
    router: { push: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => undefined,
  };
});
jest.mock("../api/watches.ts", () => ({ useWatchUnreadCount: () => ({ data: undefined }) }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "p", stepUp: jest.fn() }),
}));

let mockPermissions: { permissions: string[]; groups: never[] } | undefined;
let mockClubPermissions: string[] = [];
let mockClaim: Record<string, unknown> = {};
jest.mock("../api/queries.ts", () => ({
  useMyPermissions: () => ({ data: mockPermissions, isError: false }),
  useMyClubs: () => ({
    data: { clubs: [{ club: { id: CLUB }, permissions: mockClubPermissions }] },
  }),
  useGroup: () => ({ data: { name: "P2012", clubId: CLUB } }),
}));

const mockMutate = jest.fn();
let mockError: unknown = null;
const mutation = () => ({
  mutate: mockMutate,
  isPending: false,
  isSuccess: false,
  error: mockError,
});
const person = (id: string, name: string) => ({
  id,
  displayName: name,
  givenName: name,
  familyName: "",
  protected: false,
});
jest.mock("../api/expenses.ts", () => ({
  useClaimReceipt: () => ({ mutate: jest.fn(), error: null, isPending: false }),
}));
jest.mock("../api/group-admin.ts", () => ({
  ...jest.requireActual<Record<string, unknown>>("../api/group-admin.ts"),
  useGroupWaitlist: () => ({
    summary: { data: { capacity: 16, occupied: 16, offers: 0, waiting: 2 }, refetch: jest.fn() },
    entries: {
      data: {
        pages: [
          {
            items: [
              {
                id: ENTRY,
                person: person("x1", "Wilma"),
                status: "waiting",
                position: 2,
                requestedBy: null,
                birthYear: 2012,
                fitsBirthYears: true,
                applicantNote: null,
                offerExpiresAt: null,
                awaitingClub: false,
              },
            ],
          },
        ],
      },
      isError: false,
      isRefetching: false,
      hasNextPage: false,
      refetch: jest.fn(),
    },
  }),
  useWaitlistAction: () => mutation(),
  useExpenseClaims: () => ({
    data: {
      pages: [
        {
          items: [
            {
              id: CLAIM,
              claimant: person("x2", "Anna"),
              groupName: "P2012",
              createdAt: "2026-11-30T10:00:00Z",
              status: "submitted",
              amountMinor: 18_240,
              currency: "SEK",
              routedTo: null,
              lines: [
                {
                  id: "l1",
                  description: "Kalmarby IF",
                  quantity: 76,
                  unitAmountMinor: 240,
                  amountMinor: 18_240,
                },
              ],
              canDecide: true,
              ...mockClaim,
            },
          ],
        },
      ],
    },
    isError: false,
    isRefetching: false,
    hasNextPage: false,
    refetch: jest.fn(),
  }),
  useDecideExpenseClaim: () => mutation(),
}));

const wrap = (node: ReactNode) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 400, height: 800 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      {node}
    </IntlProvider>
  </SafeAreaProvider>
);

const problem = (detail: string) =>
  new ApiError(
    409,
    {
      type: "https://example.test/problems#conflict",
      title: "Conflict",
      status: 409,
      detail,
      requestId: "r",
    },
    "r",
  );

beforeEach(() => {
  mockMutate.mockReset();
  mockError = null;
});

describe("duty shifts", () => {
  it("are given in the club's time zone, an end before the start being the next day", () => {
    expect(
      shiftTimes({ date: "2026-12-12", start: "10:00", end: "12:30" }, "Europe/Stockholm"),
    ).toEqual({ startsAt: "2026-12-12T09:00:00.000Z", endsAt: "2026-12-12T11:30:00.000Z" });
    expect(
      shiftTimes({ date: "2026-06-12", start: "22:00", end: "01:00" }, "Europe/Stockholm"),
    ).toEqual({ startsAt: "2026-06-12T20:00:00.000Z", endsAt: "2026-06-12T23:00:00.000Z" });
    expect(shiftTimes({ date: "", start: "10:00", end: "12:00" }, "Europe/Stockholm")).toBeNull();
  });

  it("are planned two weeks back (to mark) and six weeks ahead", () => {
    expect(dutyPeriod(new Date("2026-12-03T12:00:00Z"))).toEqual({
      from: "2026-11-19",
      to: "2027-01-14",
    });
  });
});

describe("the administration entries", () => {
  it("show attesting from the derived permission and the club's shifts for its planners", () => {
    mockPermissions = { permissions: ["club.duties.manage"], groups: [] };
    mockClubPermissions = ["club.expenses.read"];
    const { result } = renderHook(() => useAdminEntries(CLUB), {
      wrapper: ({ children }: { children: ReactNode }) => wrap(children),
    });
    expect(result.current.entries.map((e) => e.key)).toEqual(["expenses", "duties"]);
    mockPermissions = { permissions: [], groups: [] };
    mockClubPermissions = [];
  });
});

describe("a group's waiting list", () => {
  it("offers a place, and asks for a reason when the API says it goes past the queue", () => {
    mockParams = { groupId: GROUP };
    const { rerender } = render(wrap(<WaitlistScreen />));
    expect(screen.getByText(/16 av 16 platser tagna/)).toBeTruthy();
    fireEvent.press(screen.getByTestId(`waitlist-offer-${ENTRY}`));
    expect(mockMutate).toHaveBeenLastCalledWith({ kind: "offer", entryId: ENTRY });

    mockError = problem("out_of_order_reason_required");
    rerender(wrap(<WaitlistScreen />));
    fireEvent.changeText(screen.getByTestId(`field-waitlist-skip-${ENTRY}`), "Syskon i laget");
    fireEvent.press(screen.getByTestId(`waitlist-offer-${ENTRY}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      kind: "offer",
      entryId: ENTRY,
      outOfOrderReason: "Syskon i laget",
    });
  });

  it("removes an entry with the reason chosen", () => {
    mockParams = { groupId: GROUP };
    render(wrap(<WaitlistScreen />));
    fireEvent.press(screen.getByTestId(`waitlist-remove-${ENTRY}`));
    fireEvent.press(screen.getByTestId(`waitlist-reason-${ENTRY}-duplicate`));
    fireEvent.press(screen.getByTestId(`waitlist-remove-confirm-${ENTRY}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      kind: "remove",
      entryId: ENTRY,
      reason: "duplicate",
    });
  });
});

describe("expense claims to attest", () => {
  it("show the lines and need a reason to reject", () => {
    mockParams = { clubId: CLUB };
    render(wrap(<ExpensesScreen />));
    expect(screen.getByText(/Kalmarby IF · 76 km/)).toBeTruthy();
    fireEvent.press(screen.getByTestId(`expense-reject-${CLAIM}`));
    expect(mockMutate).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId(`field-expense-reason-${CLAIM}`), "Bussen");
    fireEvent.press(screen.getByTestId(`expense-reject-${CLAIM}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      claimId: CLAIM,
      decision: "reject",
      reason: "Bussen",
    });
    fireEvent.press(screen.getByTestId(`expense-approve-${CLAIM}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      claimId: CLAIM,
      decision: "approve",
      reason: "Bussen",
    });
  });

  it("offer the team's cash desk where there is one, as the club's rule suggests", () => {
    mockParams = { clubId: CLUB };
    mockClaim = { cashDesk: { available: true, suggested: true } };
    render(wrap(<ExpensesScreen />));
    fireEvent.press(screen.getByTestId(`expense-approve-${CLAIM}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      claimId: CLAIM,
      decision: "approve",
      chargeCashDesk: true,
    });
    fireEvent(screen.getByTestId(`expense-desk-${CLAIM}`), "valueChange", false);
    fireEvent.press(screen.getByTestId(`expense-approve-${CLAIM}`));
    expect(mockMutate).toHaveBeenLastCalledWith({
      claimId: CLAIM,
      decision: "approve",
      chargeCashDesk: false,
    });
    mockClaim = {};
  });

  it("say why one's own claim has no buttons", () => {
    mockParams = { clubId: CLUB };
    mockClaim = { claimant: person("p", "Jag"), canDecide: false };
    render(wrap(<ExpensesScreen />));
    expect(screen.getByTestId("expense-own")).toBeTruthy();
    expect(screen.queryByTestId(`expense-approve-${CLAIM}`)).toBeNull();
    mockClaim = {};
  });
});
