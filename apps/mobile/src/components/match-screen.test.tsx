// SPDX-License-Identifier: AGPL-3.0-only
// The match screen without coverage (P3.22): choose sport and formation,
// place players, start, substitute, undo, send off, change formation. The
// server never answers here; everything shows at once from the phone's log.
import { withFallback } from "@laganda/i18n";
import { SHIPPED_MATCH_FORMATS } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { LocalNotes } from "../api/match-notes-outbox.ts";
import type { LocalMatch, MatchDocumentation, MatchPlayer } from "../api/matches.ts";
import MatchScreen from "../app/(app)/match/[activityId].tsx";
import MatchLogScreen from "../app/(app)/match-log/[activityId].tsx";

const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const CLUB = "0199d2a0-0000-7000-8000-00000000000c";
const GROUP = "0199d2a0-0000-7000-8000-000000000009";
const ME = "0199d2a0-0000-7000-8000-00000000000b";
const mockProtect = jest.fn();
const mockKept = jest.fn();

jest.mock("expo-crypto", () => ({
  randomUUID: () => "0199d2a0-0000-4000-8000-000000000001",
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => Math.random() * 256),
}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Link: () => null,
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ activityId: "0199d2a0-0000-7000-8000-00000000000a" }),
}));
jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({
    status: "signedIn",
    personId: "0199d2a0-0000-7000-8000-00000000000b",
    viewingAs: null,
    api: {},
  }),
}));
jest.mock("../api/realtime.ts", () => ({ useRealtime: () => ({ connected: false }) }));
jest.mock("./protect-screen.ts", () => ({
  useProtectScreen: (active: boolean) => {
    mockProtect(active);
  },
}));
jest.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    bytes() {
      return Promise.resolve(new Uint8Array([1, 2, 3]));
    }
    delete() {}
  },
}));
jest.mock("../cache/account-cache.ts", () => ({
  keepRecording: (id: string, bytes: ArrayBuffer) => {
    mockKept(id, bytes.byteLength);
    return true;
  },
  keptRecording: () => null,
  dropRecording: () => undefined,
  keepUnsent: () => undefined,
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
jest.mock("../cache/settings.ts", () => ({
  appSettings: {
    matchDevice: () => "0199d2a0-0000-4000-8000-0000000000dd",
    setMatchDevice: jest.fn(),
    density: () => "comfortable",
  },
}));

const id = (n: number) => `0199d2a0-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const player = (n: number, name: string): MatchPlayer => ({
  personId: id(n),
  person: {
    id: id(n),
    displayName: `${name} Berg`,
    givenName: name,
    familyName: "Berg",
    protected: false,
  },
  jerseyNumber: n,
  expected: true,
});
const doc = (over: Partial<MatchDocumentation> = {}): MatchDocumentation => ({
  activityId: ACTIVITY,
  groupId: GROUP,
  tools: ["playing_time"],
  record: null,
  events: [],
  players: [player(1, "Alva"), player(2, "Bo"), player(3, "Cleo")],
  previous: null,
  serverTime: "2026-12-20T13:00:00.000Z",
  clockOffsetMs: 0,
  ...over,
});
const formats = {
  items: SHIPPED_MATCH_FORMATS.map(({ formations, key, format }) => ({
    format: { ...format, id: null, key },
    formations: formations.map((x) => ({ ...x, id: null, groupId: null })),
  })),
};

let client: QueryClient;
function show(documentation = doc(), Shown = MatchScreen) {
  onlineManager.setOnline(false);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["match", ACTIVITY, ME, "self"], documentation);
  client.setQueryData(["activity", ACTIVITY, ME, "self"], {
    id: ACTIVITY,
    clubId: CLUB,
    title: "Hemmamatch",
  });
  client.setQueryData(["matchFormats", CLUB, ME, "self"], formats);
  client.setQueryData(["matchNotes", ACTIVITY, ME, "self"], { items: [] });
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <Shown />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}
const log = () =>
  client
    .getQueryData<LocalMatch>(["matchLocal", ACTIVITY, ME])!
    .unsent.map((e) => (e.type === "keeper_claimed" ? `claim:${e.tool}` : e.type));
const tick = (ms: number) => act(() => jest.advanceTimersByTime(ms));
/** The query cache tells the screen in the next turn of the event loop. */
const press = (testID: string) => {
  fireEvent.press(screen.getByTestId(testID));
  tick(0);
};
const choose = () => {
  press("match-sport-football_5");
  press(
    `match-formation-${SHIPPED_MATCH_FORMATS.find((f) => f.key === "football_5")!.formations[0]!.key}`,
  );
};

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse("2026-12-20T13:00:00.000Z") });
  mockProtect.mockClear();
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

describe("the score", () => {
  const manager = () => doc({ tools: ["clock", "score"], players: [] });
  const shown = (side: string) => screen.getByTestId(`score-${side}`).props.children as string;

  it("is kept with the clock by who does not place players", () => {
    show(manager());
    // The sport alone; the line-up is the coach's.
    press("match-sport-football_5");
    expect(screen.getByTestId("match-score-screen")).toBeTruthy();
    expect(screen.queryByTestId("match-pitch")).toBeNull();
    press("match-clock-main");
    press("score-own-1");
    press("score-opponent-1");
    press("score-own-1");
    expect([shown("own"), shown("opponent")]).toEqual(["2", "1"]);
    expect(log()).toEqual([
      "claim:clock",
      "period_started",
      "claim:score",
      "scored",
      "scored",
      "scored",
    ]);
    press("match-undo");
    expect(shown("own")).toBe("1");
    expect(screen.getByLabelText("Vårt lag, 1")).toBeTruthy();
  });

  it("gives a basket one, two or three points, and a set its own score", () => {
    show(manager());
    press("match-sport-basketball");
    press("score-own-3");
    press("score-own-2");
    expect(shown("own")).toBe("5");
    screen.unmount();
    show(manager());
    press("match-sport-volleyball");
    press("match-clock-main");
    press("score-opponent-1");
    expect(shown("opponent")).toBe("1");
    expect(screen.getByTestId("score-sets")).toBeTruthy();
  });

  it("kept by another phone does not stop the coach from substituting", () => {
    const at = "2026-12-20T12:58:00.000Z";
    const theirs = (n: number, tool: string, type: string, payload: Record<string, unknown>) => ({
      id: `0199d2a0-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`,
      tool,
      type,
      payload,
      occurredAt: at,
      madeAt: at,
      deviceId: "0199d2a0-0000-4000-8000-0000000000ee",
      replacesEventId: null,
    });
    const format = formats.items.find((f) => f.format.key === "football_5")!;
    show(
      doc({
        tools: ["clock", "playing_time", "score"],
        record: {
          format: format.format,
          formation: format.formations[0]!,
          status: "running",
          startedAt: at,
          finishedAt: null,
        },
        events: [
          theirs(1, "clock", "keeper_claimed", { takeover: false }),
          theirs(2, "clock", "period_started", { period: 1 }),
          theirs(3, "score", "keeper_claimed", { takeover: false }),
          theirs(4, "score", "scored", { side: "own", points: 1 }),
        ],
      }),
    );
    expect(shown("own")).toBe("1");
    expect(screen.queryByTestId("score-own-1")).toBeNull();
    expect(screen.getByText("En annan telefon sköter klockan.")).toBeTruthy();
    press("position-gk");
    press(`place-${id(1)}`);
    expect(log()).toEqual(["claim:playing_time", "lineup_changed"]);
    press("score-take-over");
    press("score-own-1");
    expect(shown("own")).toBe("2");
  });
});

describe("a form with ways to play it (P3.24)", () => {
  const LEVEL_5 = { key: "volleyball_4v4_5" };
  const basic = { format: LEVEL_5, formation: { key: "volleyball_4v4_5-basic" } };
  const both = ["clock", "playing_time", "score"];
  const setup = () => client.getQueryData<LocalMatch>(["matchLocal", ACTIVITY, ME])!.setup!.input;
  const score = (side: string, points: number) => {
    for (let i = 0; i < points; i++) press(`score-${side}-1`);
  };
  const notice = () => screen.queryByTestId("score-notice");

  it("comes with the team's own first, asks the way, and not a formation there is no choice in", () => {
    show(doc({ tools: both, teamFormats: [LEVEL_5, { key: "volleyball_4v4_4" }] }));
    const own = within(screen.getByTestId("match-forms-team"));
    expect(own.getAllByRole("button")).toHaveLength(2);
    expect(
      within(screen.getByTestId("match-forms-volleyball_4v4")).getAllByRole("button"),
    ).toHaveLength(2);
    press("match-sport-volleyball_4v4_5");
    press("match-way-timed_2x12");
    expect(screen.getByTestId("match-pitch")).toBeTruthy();
    expect(setup()).toMatchObject({ ...basic, way: "timed_2x12" });
    expect(screen.getByTestId("match-rules")).toBeTruthy();
  });

  it("asks nothing at Kidsvolley, where there is one way", () => {
    show(doc({ tools: both }));
    press("match-sport-kidsvolley_3");
    expect(setup().way).toBe("timed_10");
    press("match-clock-main");
    press("score-own-3");
    press("score-own-1");
    expect(screen.getByTestId("score-own").props.children).toBe("4");
  });

  it("suggests last time's way, plays two sets to 25 with three players, and says who won", () => {
    show(doc({ tools: both, previous: { ...basic, way: "two_sets" } }));
    press("match-same-as-last");
    expect(setup().way).toBe("two_sets");
    for (const [position, n] of [
      ["p1", 1],
      ["p2", 2],
      ["p3", 3],
    ] as const) {
      press(`position-${position}`);
      press(`place-${id(n)}`);
    }
    press("match-clock-main");
    score("own", 24);
    expect(notice()).toBeNull();
    score("own", 1);
    expect(notice()).toHaveTextContent("Vårt lag har vunnit setet.");
    press("match-clock-main");
    expect(screen.getByTestId("score-sets")).toHaveTextContent("Set 1–0");
    tick(1000);
    press("match-clock-main");
    score("opponent", 25);
    // Both sets are played: nobody has won the match.
    expect(notice()).toHaveTextContent("Motståndarna har vunnit setet.");
  });

  it("reminds of changing sides at beach, and of the won match", () => {
    show(doc({ tools: ["clock", "score"], players: [] }));
    press("match-sport-beach_volleyball");
    press("match-clock-main");
    score("own", 7);
    expect(notice()).toHaveTextContent("Dags att byta sida.");
    score("own", 1);
    expect(notice()).toBeNull();
    score("own", 13);
    press("match-clock-main");
    tick(1000);
    press("match-clock-main");
    score("own", 21);
    expect(notice()).toHaveTextContent("Vårt lag har vunnit matchen.");
  });
});

describe("who serves (P3.24)", () => {
  const all = (n: number) =>
    doc({
      tools: ["clock", "playing_time", "score"],
      players: ["Alva", "Bo", "Cleo", "Dina", "Ebbe", "Frej"]
        .slice(0, n)
        .map((name, i) => player(i + 1, name)),
    });
  const shown = (testID: string) => screen.getByTestId(testID).props.children as string;

  it("follows the score at level 5, warns before the fifth serve, and undoes", () => {
    show(all(5));
    press("match-sport-volleyball_4v4_5");
    press("match-way-two_sets");
    expect(screen.getByText(/Ange serveordningen/)).toBeTruthy();
    press("rotation-open");
    // Everyone here, in number order; Cleo before Bo Berg, and we begin.
    press("turn-earlier-3");
    expect(screen.getByText("2. Cleo Berg")).toBeTruthy();
    expect(within(screen.getByTestId("turn-2")).getByText("Vilar först")).toBeTruthy();
    press("rotation-save");
    expect(shown("rotation-server")).toBe("Alva Berg servar");
    expect(shown("rotation-next")).toBe("Sedan Cleo Berg");
    expect(screen.getByLabelText(/Alva Berg, Servar/)).toBeTruthy();
    press("match-clock-main");
    for (let i = 0; i < 3; i++) {
      tick(1000);
      press("score-own-1");
    }
    expect(shown("rotation-next")).toBe(
      "Sista serven i rad. Vinner ni bollen: rotera, Cleo Berg servar",
    );
    tick(1000);
    press("score-own-1");
    expect(shown("rotation-server")).toBe("Cleo Berg servar");
    press("match-undo");
    expect(shown("rotation-server")).toBe("Alva Berg servar");
    tick(1000);
    press("score-opponent-1");
    expect(shown("rotation-server")).toBe("Motståndarna servar. Sedan Cleo Berg");
    // Put right during the set: Bo is the one to serve.
    press("rotation-open");
    press("turn-2");
    press("rotation-save");
    expect(shown("rotation-server")).toBe("Motståndarna servar. Sedan Bo Berg");
    tick(1000);
    press("score-own-1");
    expect(shown("rotation-server")).toBe("Bo Berg servar");
  });

  it("plays a whole match with three players, two sets, without coverage", () => {
    show(all(3));
    press("match-sport-volleyball_4v4_5");
    press("match-way-two_sets");
    for (const set of [1, 2]) {
      press("rotation-open");
      if (set === 2) {
        // Last set's order; the other team begins this time.
        expect(screen.getByText("Serveordning i set 2")).toBeTruthy();
        expect(screen.getByTestId("rotation-serves-opponent").props.accessibilityState).toEqual({
          selected: true,
        });
      }
      press("rotation-save");
      press("match-clock-main");
      for (let i = 0; i < 25; i++) {
        tick(1000);
        press("score-own-1");
      }
      expect(screen.getByTestId("score-notice")).toBeTruthy();
      press("match-clock-main");
      tick(1000);
    }
    expect(screen.getByText("Set 2–0")).toBeTruthy();
    // Nobody rests with three: everyone played both sets.
    expect(screen.getByText("Ingen sitter på bänken.")).toBeTruthy();
  });

  it("is of the positions six a side, and of two at beach", () => {
    show(all(6));
    press("match-sport-volleyball");
    press("match-formation-volleyball-5-1");
    press("rotation-open");
    expect(screen.queryByTestId("turn-earlier-2")).toBeNull();
    press("turn-2");
    press("rotation-save");
    expect(shown("rotation-server")).toMatch(/servar$/);
    expect(shown("rotation-next")).toMatch(/^Sedan /);
  });
});

describe("the match screen", () => {
  it("documents a match from start to finish without coverage", () => {
    show();
    choose();
    // Line-up: the goalkeeper, before the start.
    press("position-gk");
    press(`place-${id(1)}`);
    expect(screen.getByTestId("position-gk").props.accessibilityLabel).toBe("Målvakt, Alva Berg");
    expect(log()).toEqual(["claim:clock", "claim:playing_time", "lineup_changed"]);
    press("match-clock-main");
    tick(120_000);
    expect(screen.getByTestId("match-clock").props.children).toBe("2:00");
    expect(screen.getByTestId("played-gk").props.children).toBe("2 min");
    // Bo in for Alva; Alva, with most time, is last on the bench.
    press("position-gk");
    press(`place-${id(2)}`);
    const bench = within(screen.getByTestId("match-bench")).getAllByTestId(/^bench-/);
    expect(bench.map((b) => b.props.testID as string)).toEqual([
      `bench-${id(3)}`,
      `bench-${id(1)}`,
    ]);
    // Wrong tap: undone, and the time counts as if it never happened.
    tick(5000);
    press("match-undo");
    tick(55_000);
    expect(screen.getByTestId("position-gk").props.accessibilityLabel).toBe("Målvakt, Alva Berg");
    expect(screen.getByTestId("played-gk").props.children).toBe("3 min");
    expect(screen.queryByTestId("match-undo")).toBeNull();
    // Finishing asks first.
    const ask = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    press("match-clock-main");
    expect(screen.getByTestId("match-status-break")).toBeTruthy();
    press("match-clock-main");
    tick(60_000);
    expect(screen.getByText("Period 2")).toBeTruthy();
    const { periodCount } = SHIPPED_MATCH_FORMATS.find((f) => f.key === "football_5")!.format;
    for (let period = 2; period < periodCount; period++) {
      press("match-clock-main");
      press("match-clock-main");
    }
    press("match-clock-main");
    expect(ask).not.toHaveBeenCalled();
    press("match-clock-main");
    expect(ask).toHaveBeenCalledTimes(1);
    act(() => ask.mock.calls[0]![2]![1]!.onPress!());
    tick(0);
    expect(screen.getByTestId("match-status-finished")).toBeTruthy();
    expect(screen.queryByTestId("match-clock-main")).toBeNull();
  });

  it("makes several substitutions in the same second, and changes places", () => {
    show();
    choose();
    press("position-gk");
    press(`place-${id(1)}`);
    press("match-several");
    press("position-gk");
    press(`place-${id(2)}`);
    // From the bench: tap the player, then the position.
    press(`bench-${id(3)}`);
    const other = screen
      .getAllByTestId(/^position-/)
      .map((p) => p.props.testID as string)
      .find((x) => x !== "position-gk")!;
    press(other);
    expect(log().filter((x) => x === "lineup_changed")).toHaveLength(1);
    press("match-several-make");
    expect(log().filter((x) => x === "lineup_changed")).toHaveLength(2);
    expect(screen.getByTestId("position-gk").props.accessibilityLabel).toContain("Bo Berg");
    fireEvent(screen.getByTestId("position-gk"), "longPress");
    press(other);
    expect(screen.getByTestId("position-gk").props.accessibilityLabel).toContain("Cleo Berg");
    expect(screen.getByTestId(other).props.accessibilityLabel).toContain("Bo Berg");
  });

  it("changes places from a position's list, and empties a position", () => {
    show();
    choose();
    press("position-gk");
    // Nobody is there yet, and nobody else is on the pitch.
    expect(screen.queryByTestId("match-take-off")).toBeNull();
    press(`place-${id(1)}`);
    press("match-clock-main");
    const [other, third] = screen
      .getAllByTestId(/^position-/)
      .map((p) => p.props.testID as string)
      .filter((x) => x !== "position-gk") as [string, string];
    const at = (testID: string) => screen.getByTestId(testID).props.accessibilityLabel as string;
    press(other);
    press(`place-${id(2)}`);
    tick(60_000);
    press("position-gk");
    press(`swap-${id(2)}`);
    expect(at("position-gk")).toContain("Bo Berg");
    expect(at(other)).toContain("Alva Berg");
    // To a position nobody has: their old one is empty.
    press(third);
    press(`swap-${id(2)}`);
    expect(at(third)).toContain("Bo Berg");
    expect(at("position-gk")).toBe("Målvakt, Tom");
    // They played on all the time.
    tick(60_000);
    expect(screen.getByTestId(third.replace("position-", "played-")).props.children).toBe("2 min");
    press(third);
    press("match-take-off");
    expect(at(third)).toContain("Tom");
    expect(screen.getByTestId(`bench-${id(2)}`)).toBeTruthy();
  });

  it("changes the formation during the match, and the players play on", () => {
    show();
    choose();
    press("position-gk");
    press(`place-${id(1)}`);
    const { formations } = SHIPPED_MATCH_FORMATS.find((f) => f.key === "football_5")!;
    const outfield = formations[0]!.positions.find((p) => !p.goalkeeper)!;
    press(`position-${outfield.id}`);
    press(`place-${id(2)}`);
    press("match-clock-main");
    tick(60_000);
    expect(screen.getByText(`Uppställning: ${formations[0]!.name}`)).toBeTruthy();
    press("match-change-formation");
    expect(screen.getByText("Används nu")).toBeTruthy();
    press(`match-formation-${formations[1]!.key}`);
    press("match-undo");
    expect(screen.getByText(`Uppställning: ${formations[0]!.name}`)).toBeTruthy();
    press("match-change-formation");
    press(`match-formation-${formations[1]!.key}`);
    expect(screen.getByText(`Uppställning: ${formations[1]!.name}`)).toBeTruthy();
    expect(screen.getAllByTestId(/^position-/)).toHaveLength(formations[1]!.positions.length);
    expect(screen.getByTestId("position-gk").props.accessibilityLabel).toContain("Alva Berg");
    expect(screen.queryByTestId(`bench-${id(2)}`)).toBeNull();
    tick(60_000);
    expect(screen.getByTestId("played-gk").props.children).toBe("2 min");
  });

  it("does not let someone sent off play again", () => {
    show();
    choose();
    press("position-gk");
    press(`place-${id(1)}`);
    press("position-gk");
    press("match-sent-off");
    expect(screen.getByText("Utvisad")).toBeTruthy();
    press("position-gk");
    expect(screen.queryByTestId(`place-${id(1)}`)).toBeNull();
    expect(screen.getByTestId(`place-${id(2)}`)).toBeTruthy();
  });

  it("follows another phone's match until it takes over", () => {
    const f = formats.items.find((x) => x.format.key === "football_5")!;
    const claimed = (n: number, tool: string) => ({
      id: id(n),
      tool,
      type: "keeper_claimed",
      payload: { takeover: false },
      occurredAt: "2026-12-20T12:59:00.000Z",
      madeAt: "2026-12-20T12:59:00.000Z",
      deviceId: "0199d2a0-0000-4000-8000-0000000000ee",
      replacesEventId: null,
    });
    const { key, name, positions } = f.formations[0]!;
    show(
      doc({
        record: { format: f.format, formation: { id: null, key, name, positions } } as never,
        events: [claimed(50, "clock"), claimed(51, "playing_time")],
      }),
    );
    fireEvent.press(screen.getByTestId("match-clock-main"));
    expect(client.getQueryData(["matchLocal", ACTIVITY, ME])).toBeUndefined();
    press("match-take-over");
    expect(screen.queryByTestId("match-follows")).toBeNull();
    press("match-clock-main");
    expect(log()).toEqual(["claim:clock", "claim:playing_time", "period_started"]);
  });

  it("shows a protected player by number, and blocks screenshots", () => {
    show(doc({ players: [player(1, "Alva"), { ...player(9, "X"), person: null }] }));
    choose();
    expect(screen.getByText("Skyddad spelare, nummer 9")).toBeTruthy();
    expect(mockProtect).toHaveBeenLastCalledWith(true);
  });

  it("says so when the club has turned it off", () => {
    show(doc({ tools: [] }));
    expect(screen.getByTestId("match-off")).toBeTruthy();
  });
});

describe("notes at the match", () => {
  const notes = () => client.getQueryData<LocalNotes>(["matchNotesLocal", ACTIVITY, ME])!.unsent;
  const settle = () => act(async () => jest.advanceTimersByTimeAsync(0));
  const all = doc({ tools: ["clock", "playing_time", "notes"] });

  it("are spoken while the button is held, or from one tap to the next", async () => {
    show(all);
    choose();
    fireEvent(screen.getByTestId("match-note-record"), "pressIn");
    await settle();
    expect(screen.getByTestId("match-recording")).toBeTruthy();
    expect(screen.getByText(/Anteckna inget om skador/)).toBeTruthy();
    tick(3000);
    fireEvent(screen.getByTestId("match-note-record"), "pressOut");
    await settle();
    expect(notes()).toMatchObject([{ text: null, shared: false, audio: { seconds: 3, size: 3 } }]);
    expect(mockKept).toHaveBeenCalledWith(notes()[0]!.id, 3);
    expect(screen.queryByTestId("match-recording")).toBeNull();
    // A tap, and it stops by itself after a minute.
    fireEvent(screen.getByTestId("match-note-record"), "pressIn");
    fireEvent(screen.getByTestId("match-note-record"), "pressOut");
    await settle();
    expect(screen.getByTestId("match-recording")).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(61_000));
    expect(notes()).toHaveLength(2);
    expect(notes()[1]!.audio!.seconds).toBe(60);
  });

  it("are written and shared, also in a club without playing time", async () => {
    show(doc({ tools: ["notes"] }));
    press("match-note-write");
    fireEvent.changeText(screen.getByTestId("match-note-text"), " Öva hörnor ");
    fireEvent(screen.getByTestId("match-note-share"), "valueChange", true);
    press("match-note-save");
    await settle();
    expect(notes()).toMatchObject([{ text: "Öva hörnor", shared: true, audio: null }]);
    expect(screen.getByText("Öva hörnor")).toBeTruthy();
    press(`match-note-${notes()[0]!.id}`);
    press("match-note-delete");
    expect(screen.queryByText("Öva hörnor")).toBeNull();
  });
});

describe("the timeline", () => {
  it("moves a substitution on the match clock, and the playing time follows", () => {
    const f = formats.items.find((x) => x.format.key === "football_5")!;
    const { key, name, positions } = f.formations[0]!;
    const device = "0199d2a0-0000-4000-8000-0000000000dd";
    const start = Date.parse("2026-12-20T12:00:00.000Z");
    const event = (n: number, minute: number, tool: string, type: string, payload = {}) => ({
      id: id(n),
      tool,
      type,
      payload,
      occurredAt: new Date(start + minute * 60_000).toISOString(),
      madeAt: new Date(start + minute * 60_000).toISOString(),
      deviceId: device,
      replacesEventId: null,
    });
    const place = (personId: string) => ({ changes: [{ positionId: "gk", personId }] });
    show(
      doc({
        tools: ["clock", "playing_time", "notes"],
        record: { format: f.format, formation: { id: null, key, name, positions } } as never,
        events: [
          event(50, -1, "playing_time", "lineup_changed", place(id(1))),
          event(51, 0, "clock", "period_started", { period: 1 }),
          event(52, 10, "playing_time", "lineup_changed", place(id(2))),
          event(53, 15, "clock", "match_finished"),
        ],
      }),
      MatchLogScreen,
    );
    expect(screen.getByText("Före")).toBeTruthy();
    expect(screen.getByText("11′")).toBeTruthy();
    fireEvent.press(screen.getAllByTestId("log-lineup_changed")[1]!);
    tick(0);
    expect(screen.getByTestId("correct-time").props.children).toBe("10:00");
    press("correct-earlier-60");
    press("correct-earlier-10");
    expect(screen.getByTestId("correct-time").props.children).toBe("8:50");
    press("correct-save");
    expect(screen.getByText("9′")).toBeTruthy();
    expect(screen.getByText("Rättad")).toBeTruthy();
    // The end cannot come before the start of the period.
    fireEvent.press(screen.getByTestId("log-match_finished"));
    tick(0);
    for (let i = 0; i < 4; i++) press("correct-earlier-300");
    expect(screen.getByTestId("correct-earlier-60").props.accessibilityState).toMatchObject({
      disabled: true,
    });
    press("match-correct-close");
    // Taken away: asked once.
    const ask = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    fireEvent.press(screen.getAllByTestId("log-lineup_changed")[1]!);
    tick(0);
    press("correct-remove");
    act(() => ask.mock.calls.at(-1)![2]![1]!.onPress!());
    tick(0);
    expect(screen.getAllByTestId("log-lineup_changed")).toHaveLength(1);
  });
});
