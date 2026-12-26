// SPDX-License-Identifier: AGPL-3.0-only
// P3.34 parts C and D: the order on an activity and a group, "Skriv till
// ledarna", how many are told when cancelling, Mer under three headings, the
// time zone as one row, and help. Also against a server without the new
// endpoints (404) and without coverage.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { ChatSummary } from "./api/queries.ts";
import { ChatRow } from "./components/chat-parts.tsx";
import { HelpLink } from "./components/help.tsx";

const ME = "0199a000-0000-7000-8000-000000000001";
const ELSA = "0199a000-0000-7000-8000-000000000003";
const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const ACTIVITY = "0199a000-0000-7000-8003-000000000001";
const CHAT = "0199a000-0000-7000-8004-000000000001";

let mockParams: Record<string, string> = {};
const mockPush = jest.fn();
const mockHeader: { headerRight?: () => ReactNode }[] = [];
jest.mock("expo-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) => {
      if (options) mockHeader.push(options);
      return null;
    },
  },
  router: { push: (href: string) => mockPush(href) as unknown, replace: jest.fn() },
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
const mockBrowser = jest.fn().mockResolvedValue({ type: "opened" });
jest.mock("expo-web-browser", () => ({
  openBrowserAsync: (url: string) => mockBrowser(url) as unknown,
}));
jest.mock("./components/protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("./app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
let mockViewingAs: string | null = null;
const mockGET = jest.fn();
const mockPOST = jest.fn();
const mockPATCH = jest.fn();
const mockApi = { GET: mockGET, POST: mockPOST, PATCH: mockPATCH } as unknown as ApiClient;
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({
    personId: "0199a000-0000-7000-8000-000000000001",
    viewingAs: mockViewingAs,
    setViewingAs: jest.fn(),
    signOut: jest.fn(),
    api: mockApi,
  }),
}));

const person = (id: string, name: string) => ({
  id,
  displayName: name,
  givenName: name.split(" ")[0]!,
  familyName: name.split(" ")[1] ?? "",
  picture: null,
});
const activity = (more: Record<string, unknown> = {}) => ({
  id: ACTIVITY,
  clubId: CLUB,
  timeZone: "Europe/Stockholm",
  kind: "training",
  title: "Träning",
  status: "scheduled",
  cancelledReason: null,
  startsAt: "2099-01-01T16:00:00Z",
  endsAt: "2099-01-01T17:00:00Z",
  allDay: false,
  meetAt: null,
  meetPlace: null,
  location: null,
  locationText: "Strandhallen",
  notes: "Ta med vatten",
  leaderNotes: null,
  transportMode: "shared",
  responseMode: "requested",
  groups: [{ id: GROUP, name: "F2017" }],
  leaders: [],
  canManage: true,
  ...more,
});
const permissions = (...held: string[]) => ({
  permissions: [],
  groups: [{ groupId: GROUP, permissions: held }],
});

/** What the server answers, by path; everything else is a 404, as on an older server. */
let answers: Record<string, unknown>;
const serve = (path: string) =>
  path in answers
    ? Promise.resolve({ data: answers[path] })
    : Promise.reject(
        new ApiError(404, { type: "about:blank", title: "", status: 404 } as never, undefined),
      );

const LEADERS = "/api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat";
const COUNT = "/api/v1/activities/{activityId}/cancellation";

const show = async (node: ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          {node}
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await settle();
};
const settle = () => act(() => jest.advanceTimersByTimeAsync(50));
const press = async (id: string) => {
  fireEvent.press(screen.getByTestId(id));
  await settle();
};
/** Where the elements are in the screen, by the order they are drawn. */
const inOrder = (...ids: string[]) => {
  const drawn = screen.getAllByTestId(/./).map((node) => node.props.testID as string);
  const at = ids.map((id) => drawn.indexOf(id));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};
type Page = { default: () => ReactNode };
/* eslint-disable @typescript-eslint/no-require-imports -- after the mocks */
const page = {
  activity: () => (require("./app/(app)/activities/[activityId].tsx") as Page).default,
  group: () => (require("./app/(app)/groups/[groupId].tsx") as Page).default,
  more: () => (require("./app/(app)/(tabs)/home.tsx") as Page).default,
  settings: () => (require("./app/(app)/settings/index.tsx") as Page).default,
  newActivity: () => (require("./app/(app)/activities/new/[groupId].tsx") as Page).default,
};
/* eslint-enable @typescript-eslint/no-require-imports */
const open = (name: keyof typeof page) => {
  const Screen = page[name]();
  return show(<Screen />);
};

beforeEach(() => {
  jest.useFakeTimers();
  mockViewingAs = null;
  mockParams = { activityId: ACTIVITY, groupId: GROUP };
  mockHeader.length = 0;
  for (const mock of [mockPush, mockBrowser, mockPOST, mockPATCH]) mock.mockClear();
  mockGET.mockImplementation(serve);
  mockPOST.mockResolvedValue({ data: { id: CHAT } });
  answers = {
    "/api/v1/activities/{activityId}": activity(),
    "/api/v1/groups/{groupId}": {
      id: GROUP,
      clubId: CLUB,
      kind: "team",
      name: "F2017",
      owners: [],
      archived: false,
      canManageWaitlist: true,
      canReadBudget: true,
      canGiveBadges: true,
    },
    "/api/v1/groups/{groupId}/members": { items: [], nextCursor: null, totalCount: 0 },
    "/api/v1/groups/{groupId}/activities": {
      items: [activity()],
      canManage: true,
      canReadAttendance: true,
    },
    "/api/v1/me/permissions": permissions("group.announcements.send"),
    "/api/v1/clubs/{clubId}": { id: CLUB, timeZone: "Europe/Stockholm" },
    "/api/v1/clubs/{clubId}/locations": { items: [] },
    "/api/v1/me/clubs": {
      clubs: [{ club: { id: CLUB, name: "Strandviken" }, membership: null, roles: [] }],
    },
    "/api/v1/me/groups": {
      groups: [
        {
          group: { id: GROUP, name: "F2017", kind: "team" },
          club: { id: CLUB, name: "Strandviken" },
          functions: ["head_coach"],
        },
      ],
      wards: [],
    },
    "/api/v1/me/wards": {
      wards: [{ person: person(ELSA, "Elsa Berg"), rights: ["act_on_behalf"] }],
    },
    "/api/v1/meta/client": { features: ["me.preferences"] },
    "/api/v1/me": {
      personId: ME,
      person: person(ME, "Anna Berg"),
      preferences: { locale: null, timeZone: "Europe/Oslo", theme: null },
    },
  };
});
afterEach(() => {
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

describe("an activity", () => {
  it("says when and where first, then the leader's tools together", async () => {
    await open("activity");
    inOrder("activity-when", "activity-place", "activity-tools", "take-attendance");
    inOrder("take-attendance", "manage-activity", "activity-leaders");
    expect(screen.getByText("Hantera aktiviteten")).toBeTruthy();
  });

  it("shows no tools to somebody who does not lead it", async () => {
    answers["/api/v1/activities/{activityId}"] = activity({ canManage: false });
    answers["/api/v1/me/groups"] = { groups: [], wards: [] };
    await open("activity");
    expect(screen.queryByTestId("activity-tools")).toBeNull();
    expect(screen.getByTestId("activity-place")).toBeTruthy();
  });

  it("says how many are told before it is cancelled", async () => {
    answers[COUNT] = { recipients: 3, untold: null };
    await open("activity");
    expect(mockGET).not.toHaveBeenCalledWith(COUNT, expect.anything());
    await press("activity-cancel");
    expect(screen.getByTestId("activity-cancel-told")).toHaveTextContent(
      "3 personer får besked om att aktiviteten är inställd.",
    );
    await press("activity-cancel-keep");
    expect(screen.queryByTestId("activity-cancel-told")).toBeNull();
    expect(mockPOST).not.toHaveBeenCalled();
  });

  it("is cancelled as before on a server that cannot say how many", async () => {
    await open("activity");
    await press("activity-cancel");
    expect(screen.queryByTestId("activity-cancel-told")).toBeNull();
    await press("activity-cancel-confirm");
    expect(mockPOST).toHaveBeenCalledTimes(1);
  });
});

describe("Skriv till ledarna", () => {
  it("opens the chat with all of them", async () => {
    answers[LEADERS] = { canWrite: true };
    await open("activity");
    expect(screen.getByText("Skriv till ledarna")).toBeTruthy();
    await press(`write-to-leaders-${GROUP}`);
    expect(mockPOST).toHaveBeenCalledWith(LEADERS, {
      params: { path: { clubId: CLUB, groupId: GROUP } },
    });
    expect(mockPush).toHaveBeenCalledWith(`/chats/${CLUB}/${CHAT}`);
  });

  it("says which group when there are two", async () => {
    answers[LEADERS] = { canWrite: true };
    answers["/api/v1/activities/{activityId}"] = activity({
      groups: [
        { id: GROUP, name: "F2017" },
        { id: ACTIVITY, name: "P2016" },
      ],
    });
    await open("activity");
    expect(screen.getByText("Skriv till ledarna i P2016")).toBeTruthy();
  });

  it("is hidden when the server says no, has no answer, or one acts for a ward", async () => {
    await open("activity");
    expect(screen.queryByTestId(`write-to-leaders-${GROUP}`)).toBeNull();
    screen.unmount();
    answers[LEADERS] = { canWrite: false };
    await open("activity");
    expect(screen.queryByTestId(`write-to-leaders-${GROUP}`)).toBeNull();
    screen.unmount();
    mockViewingAs = ELSA;
    answers[LEADERS] = { canWrite: true };
    await open("activity");
    expect(screen.queryByTestId(`write-to-leaders-${GROUP}`)).toBeNull();
  });

  it("shows the leaders who writes and to which group, and the writer its name", async () => {
    const chat = (more: Partial<ChatSummary>) =>
      ({
        id: CHAT,
        clubId: CLUB,
        clubName: "Strandviken",
        kind: "group",
        name: "Ledarna i F2017",
        groups: [{ id: GROUP, name: "F2017" }],
        leadersOfGroupId: GROUP,
        counterpart: null,
        membership: null,
        unreadCount: 0,
        lastMessage: null,
        lastMessageAt: null,
        ...more,
      }) as unknown as ChatSummary;
    await show(
      <>
        <ChatRow chat={chat({})} />
        <ChatRow
          chat={chat({
            counterpart: { kind: "person", person: person(ELSA, "Elsa Berg") },
          } as Partial<ChatSummary>)}
        />
      </>,
    );
    expect(screen.getByText("Ledarna i F2017")).toBeTruthy();
    expect(screen.getByText("Elsa Berg till ledarna i F2017")).toBeTruthy();
  });
});

describe("a group", () => {
  it("has at most three buttons before what comes next, the rest folded away", async () => {
    answers[LEADERS] = { canWrite: true };
    await open("group");
    inOrder(
      "group-new-activity",
      "group-attendance",
      "group-new-announcement",
      `group-activity-${ACTIVITY}`,
      "group-manage",
      `write-to-leaders-${GROUP}`,
    );
    expect(screen.getByText("Hantera laget")).toBeTruthy();
    expect(screen.queryByTestId("group-budget")).toBeNull();
    await press("group-manage-toggle");
    await press("group-budget");
    expect(mockPush).toHaveBeenCalledWith(`/budget/${GROUP}`);
    expect(screen.getByTestId("group-badges")).toBeTruthy();
  });

  it("shows a member only what they can do", async () => {
    answers[LEADERS] = { canWrite: true };
    answers["/api/v1/me/permissions"] = permissions();
    answers["/api/v1/groups/{groupId}"] = {
      ...(answers["/api/v1/groups/{groupId}"] as object),
      canManageWaitlist: false,
      canReadBudget: false,
      canGiveBadges: false,
    };
    answers["/api/v1/groups/{groupId}/activities"] = { items: [activity()], canManage: false };
    await open("group");
    expect(screen.queryByTestId("group-manage")).toBeNull();
    inOrder(`write-to-leaders-${GROUP}`, `group-activity-${ACTIVITY}`);
  });
});

describe("a new activity", () => {
  const DEFAULTS = "/api/v1/groups/{groupId}/activity-defaults";
  const title = () => screen.getByTestId("field-title").props.value as string;

  it("begins with the kind the server says, else with training", async () => {
    answers[DEFAULTS] = { kind: "meeting", profileKind: null };
    await open("newActivity");
    expect(title()).toBe("Möte");
    screen.unmount();
    delete answers[DEFAULTS];
    await open("newActivity");
    expect(title()).toBe("Träning");
  });

  it("lets the answers follow the kind until one chooses", async () => {
    await open("newActivity");
    const asked = (mode: string) =>
      screen.getByTestId(`activity-responseMode-${mode}`).props.accessibilityState as {
        checked?: boolean;
        selected?: boolean;
      };
    const chosen = (mode: string) => Boolean(asked(mode).checked ?? asked(mode).selected);
    expect(chosen("optional")).toBe(true);
    await press("activity-kind-match");
    expect(chosen("requested")).toBe(true);
    await press("activity-responseMode-none");
    await press("activity-kind-training");
    expect(chosen("none")).toBe(true);
  });
});

describe("Mer and Inställningar", () => {
  it("has three headings, with fees one tap away", async () => {
    await open("more");
    inOrder("more-to-do", "open-attendance", "more-family", "open-payments", "open-family");
    inOrder(`viewing-as-${ELSA}`, "more-clubs", `group-${GROUP}`, "open-help");
    for (const heading of ["Att göra", "Min familj", "Föreningar"])
      expect(screen.getByText(heading)).toBeTruthy();
    await press("open-payments");
    expect(mockPush).toHaveBeenCalledWith("/settings/payments");
  });

  it("points from the settings to the fees, and shows the time zone as one row", async () => {
    await open("settings");
    expect(screen.queryByTestId("open-family")).toBeNull();
    expect(screen.getByText("Finns nu under Mer.")).toBeTruthy();
    expect(screen.getByText("Europe/Oslo")).toBeTruthy();
    expect(screen.queryByTestId("timezone-input")).toBeNull();
    await press("open-timezone");
    fireEvent.changeText(screen.getByTestId("timezone-input"), "stock");
    mockPATCH.mockResolvedValue({ data: {} });
    await press("timezone-Europe/Stockholm");
    expect(mockPATCH).toHaveBeenCalledWith(
      "/api/v1/me/preferences",
      expect.objectContaining({ body: { timeZone: "Europe/Stockholm" } }),
    );
    expect(screen.queryByTestId("timezone-input")).toBeNull();
  });
});

describe("help", () => {
  it("opens the web's page for the screen, in one's language", async () => {
    await open("activity");
    const button = mockHeader.at(-1)?.headerRight?.();
    screen.unmount();
    await show(button);
    fireEvent.press(screen.getByLabelText("Hjälp med den här sidan"));
    expect(mockBrowser).toHaveBeenCalledWith(
      expect.stringMatching(/^https?:\/\/[^/]+\/help\/sv\/answer-activity$/),
    );
  });

  it("says that it needs a connection", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    onlineManager.setOnline(false);
    await show(<HelpLink />);
    fireEvent.press(screen.getByText("Hjälp"));
    expect(alert).toHaveBeenCalledWith("Kräver anslutning. Försök igen när du är online.");
    expect(mockBrowser).not.toHaveBeenCalled();
  });
});
