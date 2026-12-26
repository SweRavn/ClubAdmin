// SPDX-License-Identifier: AGPL-3.0-only
// The attendance screen (P3.34 part A): answers are not marks, one button
// for everyone who answered yes, no save button, and a bar that says
// whether the marks are on the phone or sent.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { SEND_AFTER_MS } from "../api/attendance-outbox.ts";
import { registerOutbox } from "../api/outbox.ts";
import AttendanceScreen from "../app/(app)/attendance/[activityId].tsx";

const mockActivity = "0199d2a0-0000-7000-8000-00000000000a";
let mockSheet: Record<string, unknown>;
let mockIds = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `key-${++mockIds}` }));
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<{
    useEffect: (effect: () => unknown, on: unknown[]) => void;
  }>("react");
  return {
    Stack: { Screen: () => null },
    useLocalSearchParams: () => ({ activityId: mockActivity }),
    useFocusEffect: (effect: () => unknown) => useEffect(effect, [effect]),
  };
});
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: {} }),
}));
jest.mock("./protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
jest.mock("../cache/account-cache.ts", () => ({
  keepWrite: jest.fn(),
  dropWrite: jest.fn(),
  keptWrites: () => [],
}));
jest.mock("../api/queries.ts", () => ({
  useAttendance: () => ({ data: mockSheet, isRefetching: false, refetch: jest.fn() }),
  useActivity: () => ({ data: undefined }),
  useMyGroups: () => ({ data: undefined }),
  useGroupsMembers: () => [],
}));

const row = (id: string, more: Record<string, unknown> = {}) => ({
  person: { id, displayName: id, givenName: id, familyName: "Berg", picture: null },
  role: "participant",
  status: null,
  suggested: null,
  guest: false,
  recordedAt: null,
  correctedReason: null,
  ...more,
});
const sheetOf = (more: Record<string, unknown> = {}) => ({
  activityId: mockActivity,
  locked: false,
  open: true,
  canRecord: true,
  canCorrect: false,
  participants: [
    row("Alva", { suggested: "present" }),
    row("Bo", { suggested: "excused" }),
    row("Cleo", { suggested: "present", status: "absent" }),
    row("Didrik"),
  ],
  leaders: [row("Erik", { role: "leader", suggested: "present" })],
  parts: [],
  hasProtected: false,
  hints: [],
  ...more,
});

let client: QueryClient;
const PUT = jest.fn();
const show = () =>
  render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <AttendanceScreen />
        </IntlProvider>
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
/** Until the marks are sent and the answer is shown. */
const untilSent = () => wait(SEND_AFTER_MS + 100);
const press = async (id: string) => {
  fireEvent.press(screen.getByTestId(id));
  await wait(0);
};
const checked = (status: string, id: string) =>
  screen.getByTestId(`mark-${status}-${id}`).props.accessibilityState as { checked: boolean };
const sentMarks = (call: number) =>
  (PUT.mock.calls[call] as [string, { body: { marks: { personId: string; status: string }[] } }])[1]
    .body;

beforeEach(() => {
  jest.useFakeTimers();
  PUT.mockReset().mockResolvedValue({ data: {} });
  mockSheet = sheetOf();
  client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  registerOutbox(client, { PUT } as unknown as ApiClient);
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

describe("AttendanceScreen", () => {
  it("shows an answer without marking it, and has no save button", () => {
    show();
    expect(checked("present", "Alva").checked).toBe(false);
    expect(screen.getByText("Har svarat: Kommer inte")).toBeTruthy();
    expect(screen.getByLabelText("Alva, Ej markerad, Har svarat: Kommer")).toBeTruthy();
    expect(screen.getByLabelText("Alva: Närvarande")).toBeTruthy();
    expect(screen.queryByTestId("attendance-correct")).toBeNull();
    screen.unmount();
    expect(PUT).not.toHaveBeenCalled();
  });

  it("marks everyone who answered yes and has no mark, and nobody else", async () => {
    show();
    await press("mark-absent-Alva");
    expect(screen.getByText("Alla som svarat Kommer är här")).toBeTruthy();
    await press("mark-all-yes");
    expect(checked("absent", "Alva").checked).toBe(true);
    expect(screen.getByLabelText("Alva, Frånvarande, Har svarat: Kommer")).toBeTruthy();
    expect(checked("present", "Erik").checked).toBe(true);
    expect(checked("absent", "Cleo").checked).toBe(true);
    await untilSent();
    expect(sentMarks(0).marks).toMatchObject([
      { personId: "Alva", status: "absent", role: "participant" },
      { personId: "Erik", status: "present", role: "leader" },
    ]);
  });

  it("says that a tap is on the phone, and then that it is sent", async () => {
    mockSheet = sheetOf({ participants: [row("Didrik")], leaders: [] });
    show();
    expect(screen.getByTestId("attendance-state-none")).toBeTruthy();
    await press("mark-present-Didrik");
    expect(screen.getByTestId("attendance-state-phone")).toBeTruthy();
    mockSheet = sheetOf({ participants: [row("Didrik", { status: "present" })], leaders: [] });
    await untilSent();
    expect(screen.getByTestId("attendance-state-sent")).toBeTruthy();
    // The same again is nothing new.
    await press("mark-present-Didrik");
    await untilSent();
    expect(PUT).toHaveBeenCalledTimes(1);
  });

  it("opens by the phone's clock a sheet that was fetched the day before", async () => {
    onlineManager.setOnline(false);
    const window = {
      startsAt: new Date(Date.now() + 90 * 60_000).toISOString(),
      lockDays: 30,
      cancelled: false,
      mayRecord: true,
      mayCorrect: false,
    };
    mockSheet = sheetOf({ open: false, canRecord: false, window });
    show();
    expect(screen.getByText("Närvaro kan tas från en timme före start.")).toBeTruthy();
    await press("mark-present-Didrik");
    expect(checked("present", "Didrik").checked).toBe(false);
    // Half an hour later, with the screen still open.
    await wait(31 * 60_000);
    await press("mark-present-Didrik");
    expect(checked("present", "Didrik").checked).toBe(true);
    // Fetched anew: moved to tomorrow. The mark stays on the phone, and says so.
    screen.unmount();
    mockSheet = sheetOf({
      window: { ...window, startsAt: new Date(Date.now() + 86_400_000).toISOString() },
    });
    show();
    expect(checked("present", "Didrik").checked).toBe(true);
    expect(screen.getByText(/^Närvaron har inte öppnat än/)).toBeTruthy();
  });

  it("sends at once when the leader leaves", async () => {
    show();
    await press("mark-present-Didrik");
    expect(PUT).not.toHaveBeenCalled();
    screen.unmount();
    await wait(0);
    expect(PUT).toHaveBeenCalledTimes(1);
  });

  it("keeps the marks without coverage when the screen is opened again", async () => {
    onlineManager.setOnline(false);
    show();
    await press("mark-present-Didrik");
    screen.unmount();
    show();
    expect(checked("present", "Didrik").checked).toBe(true);
    expect(screen.getByText(/^Offline: närvaron sparas i telefonen/)).toBeTruthy();
    expect(PUT).not.toHaveBeenCalled();
  });

  it("shows a refusal with its reason and undoes the marks", async () => {
    PUT.mockRejectedValue(
      new ApiError(
        403,
        { type: "about:blank", title: "", status: 403, detail: "attendance_locked" } as never,
        undefined,
      ),
    );
    show();
    await press("mark-present-Didrik");
    await untilSent();
    expect(screen.getByTestId("attendance-refused")).toBeTruthy();
    expect(screen.getByText(/Närvaron är låst\./)).toBeTruthy();
    expect(checked("present", "Didrik").checked).toBe(false);
    await press("attendance-refused-dismiss");
    expect(screen.queryByTestId("attendance-refused")).toBeNull();
  });

  it("says when somebody else's newer mark counts", async () => {
    PUT.mockResolvedValue({
      data: { attendance: { participants: [], leaders: [] }, stale: ["Didrik"] },
    });
    show();
    await press("mark-present-Didrik");
    mockSheet = sheetOf({ participants: [row("Didrik", { status: "absent" })] });
    await untilSent();
    expect(checked("absent", "Didrik").checked).toBe(true);
    expect(screen.getByTestId("attendance-note-Didrik")).toBeTruthy();
    await press("attendance-stale-dismiss");
    expect(screen.queryByTestId("attendance-stale")).toBeNull();
  });

  it("sends corrections after the lock only when asked to, with the reason", async () => {
    mockSheet = sheetOf({ locked: true, canRecord: false, canCorrect: true });
    show();
    expect(screen.queryByTestId("mark-all-yes")).toBeNull();
    await press("mark-present-Cleo");
    await wait(SEND_AFTER_MS * 2);
    await press("attendance-correct");
    expect(PUT).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("correction-reason"), "Kom sent");
    await press("attendance-correct");
    expect(sentMarks(0)).toMatchObject({
      marks: [{ personId: "Cleo", status: "present" }],
      correctedReason: "Kom sent",
    });
    expect(sentMarks(0).marks).toHaveLength(1);
  });
});
