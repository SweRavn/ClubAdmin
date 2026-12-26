// SPDX-License-Identifier: AGPL-3.0-only
// Training plans in the app (P3.13 part B): the plan on the activity, read
// with its pictures from the phone, changed with one tap, and an exercise
// written with a photo.
import { withFallback } from "@laganda/i18n";
import { onlineManager } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { ActivityTrainingPlans } from "../api/training.ts";
import WriteExerciseScreen from "../app/(app)/training-exercise/[activityId].tsx";
import TrainingPlanScreen from "../app/(app)/training-plan/[activityId].tsx";
import EditTrainingPlanScreen from "../app/(app)/training-plan-edit/[activityId].tsx";
import { ActivityPlan } from "./training-plan.tsx";

const mockId = "0199a000-0000-7000-8014-000000000001";
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => null, { Screen: () => null }),
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ activityId: mockId }),
  useFocusEffect: () => undefined,
}));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchCameraAsync: () =>
    Promise.resolve({ canceled: false, assets: [{ uri: "file:///p.jpg", width: 40, height: 30 }] }),
}));
let mockActivity: Record<string, unknown>;
jest.mock("../api/queries.ts", () => ({
  useActivity: () => ({ data: mockActivity }),
  useGroup: () => ({ data: { profile: { key: "volleyball" }, sport: "Volleyboll" } }),
}));

let mockPlans: ActivityTrainingPlans;
const mockSave = jest.fn();
const mockWrite = jest.fn();
const mockLibrary = [
  { id: "i9", versionId: "v9", kind: "exercise", status: "draft", title: "Hoppserve", tags: [] },
];
jest.mock("../api/training.ts", () => ({
  useTrainingPlans: () => ({ data: mockPlans, isRefetching: false, refetch: jest.fn() }),
  usePlanPictures: () => (id: string) => (id === "here" ? "file:///here.webp" : null),
  usePutTrainingPlans: () => ({ mutate: mockSave, isPending: false, error: null }),
  useTrainingItems: () => ({ data: { items: mockLibrary, nextCursor: null } }),
  useWriteExercise: () => ({ mutate: mockWrite, isPending: false, error: null }),
  planItems: (plans: ActivityTrainingPlans) =>
    plans.items.map((i) => ({ versionId: i.version.id, note: i.note })),
}));

const content = (title: string, more = {}) => ({
  title,
  language: "sv",
  profileKey: null,
  ageFrom: 8,
  ageTo: 10,
  playersFrom: null,
  playersTo: null,
  minutes: null,
  tags: [],
  purpose: null,
  instructions: null,
  variations: null,
  coachingPoints: null,
  equipment: null,
  area: null,
  videos: [],
  ...more,
});
const picture = (id: string) => ({
  id,
  alt: "Tre spelare i en triangel",
  status: "ready",
  width: 1600,
  height: 1000,
  images: { small: `https://storage/${id}`, large: `https://storage/${id}` },
});
const SESSION = {
  version: {
    id: "v1",
    itemId: "i1",
    kind: "session",
    number: 1,
    createdAt: "2026-11-01T10:00:00Z",
    content: content("Volleyboll 9 år", { minutes: 90 }),
    pictures: [],
    blocks: [
      {
        minutes: 65,
        text: "Byt efter halva tiden",
        exercise: {
          itemId: "i2",
          versionId: "v2",
          content: content("Fingerslag i trianglar", {
            instructions: "Slå till **nästa** spelare.",
            videos: [{ url: "https://film.example/abc", caption: null }],
          }),
          pictures: [picture("here"), picture("gone")],
          credits: [],
          newerVersionId: null,
        },
      },
      { minutes: 15, text: "Vattenpaus", exercise: null },
    ],
    credits: [],
  },
  note: "Ta med västarna",
  newerVersionId: "v3",
};
const EXERCISE = {
  version: {
    ...SESSION.version,
    id: "v5",
    itemId: "i5",
    kind: "exercise",
    content: content("Kull med boll"),
    blocks: [],
  },
  note: null,
  newerVersionId: null,
};
const plansOf = (extra: Record<string, unknown>) =>
  ({
    source: "series",
    seriesHasPlan: true,
    items: [SESSION],
    ...extra,
  }) as unknown as ActivityTrainingPlans;

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <IntlProvider locale="sv" messages={withFallback("sv")} timeZone="Europe/Stockholm">
        {ui}
      </IntlProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockPlans = plansOf({});
  mockActivity = {
    groups: [],
    id: mockId,
    clubId: "c",
    title: "Träning",
    startsAt: "2026-11-02T16:30:00Z",
    endsAt: "2026-11-02T18:00:00Z",
    allDay: false,
    tools: ["training_plans"],
    canPlan: true,
  };
});
afterEach(() => onlineManager.setOnline(true));

const shown = () => mockActivity as unknown as Parameters<typeof ActivityPlan>[0]["activity"];

it("the activity shows the plan with its time and where it comes from", () => {
  show(<ActivityPlan activity={shown()} />);
  expect(screen.getByText("Volleyboll 9 år")).toBeTruthy();
  expect(screen.getByText("80 av 90 minuter planerade")).toBeTruthy();
  expect(screen.getByText("Planen kommer från serien.")).toBeTruthy();
  fireEvent.press(screen.getByTestId("open-training-plan"));
  expect(router.push).toHaveBeenCalledWith(`/training-plan/${mockId}`);
});

it("without a plan the section is there only where the tool is on", () => {
  mockPlans = plansOf({ source: null, seriesHasPlan: false, items: [] });
  show(<ActivityPlan activity={shown()} />);
  fireEvent.press(screen.getByText("Välj plan"));
  expect(router.push).toHaveBeenCalledWith(`/training-plan-edit/${mockId}`);
  screen.unmount();
  mockActivity.tools = [];
  show(<ActivityPlan activity={shown()} />);
  expect(screen.queryByTestId("activity-training-plan")).toBeNull();
});

it("a tap opens an exercise, with pictures from the phone and films only on a tap", () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  show(<TrainingPlanScreen />);
  expect(screen.getByText("Ta med västarna")).toBeTruthy();
  expect(screen.getByText("Byt efter halva tiden")).toBeTruthy();
  expect(screen.getByText("2. Egen del")).toBeTruthy();
  expect(screen.queryByText("Så här gör ni")).toBeNull();
  fireEvent.press(screen.getByTestId("training-block-open-1"));
  expect(screen.getByText("Så här gör ni")).toBeTruthy();
  expect(screen.getByTestId("training-picture-here").props.source).toEqual([
    expect.objectContaining({ uri: "file:///here.webp" }),
  ]);
  expect(screen.getByTestId("picture-missing-gone")).toHaveTextContent(
    "Bilden visas när du har nät.",
  );
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText("Film (film.example)"));
  expect(open).toHaveBeenCalledWith("https://film.example/abc");
});

it("what another club shared says whose it is, and what was taken back that it is gone", () => {
  const shared = { itemId: "s1", publisher: "Strandvikens VK", licence: "view-only" };
  const credit = {
    sharedVersionId: "sv1",
    title: "Serve",
    credit: "Strandvikens VK",
    licence: "view-only",
    url: null,
    changed: false,
  };
  mockPlans = plansOf({
    source: "activity",
    gone: 1,
    items: [
      { ...EXERCISE, version: { ...EXERCISE.version, shared, credits: [credit] } },
      {
        ...SESSION,
        version: {
          ...SESSION.version,
          blocks: [{ minutes: 10, text: null, exercise: null, goneVersionId: "sv2" }],
        },
      },
    ],
  });
  show(<TrainingPlanScreen />);
  expect(screen.getByText("Upphov")).toBeTruthy();
  expect(screen.getByText("Serve av Strandvikens VK, får inte kopieras")).toBeTruthy();
  expect(screen.getByText("1. Övningen finns inte längre")).toBeTruthy();
  expect(screen.getByText(/^En del av planen delas inte längre/)).toBeTruthy();
});

it("a picture in a text stands where the text has it, and only there (ADR 0088)", () => {
  const id = "0199a000-0000-7000-8000-00000000000a";
  mockPlans = plansOf({
    items: [
      {
        ...EXERCISE,
        version: {
          ...EXERCISE.version,
          content: content("Kull med boll", {
            purpose: "Bli **varm**",
            instructions: `Ställ upp.\n\n![Två lag](picture:${id})\n\nSpring.`,
          }),
          pictures: [picture(id), picture("here")],
        },
      },
    ],
  });
  show(<TrainingPlanScreen />);
  expect(screen.getByText("varm")).toBeTruthy();
  // Not here yet: it has its place, from the API's width and height.
  expect(screen.getAllByTestId(`picture-missing-${id}`)).toHaveLength(1);
  expect(screen.getAllByTestId("training-picture-here")).toHaveLength(1);
  expect(screen.queryByText(/picture:/)).toBeNull();
  const inOrder = screen.getAllByText(/^(Ställ upp\.|Spring\.|Bilden visas när du har nät\.)$/);
  expect(inOrder).toHaveLength(3);
  expect(inOrder[0]).toHaveTextContent("Ställ upp.");
  expect(inOrder[1]).toHaveTextContent("Bilden visas när du har nät.");
  expect(inOrder[2]).toHaveTextContent("Spring.");
});

it("who does not plan the activity gets nothing", () => {
  mockActivity.canPlan = false;
  show(<TrainingPlanScreen />);
  expect(screen.queryByText("Volleyboll 9 år")).toBeNull();
});

it("one tap moves, removes, adds or takes the newer version, and keeps the notes", () => {
  mockPlans = plansOf({ source: "activity", items: [SESSION, EXERCISE] });
  show(<EditTrainingPlanScreen />);
  const session = { versionId: "v1", note: "Ta med västarna" };
  const exercise = { versionId: "v5", note: null };
  fireEvent.press(screen.getByLabelText("Flytta ner Volleyboll 9 år"));
  expect(mockSave).toHaveBeenLastCalledWith([exercise, session]);
  fireEvent.press(screen.getByLabelText("Ta bort Kull med boll ur planen"));
  expect(mockSave).toHaveBeenLastCalledWith([session]);
  fireEvent.press(screen.getByTestId("plan-newer-0"));
  expect(mockSave).toHaveBeenLastCalledWith([{ ...session, versionId: "v3" }, exercise]);
  fireEvent.press(screen.getByLabelText("Lägg till Hoppserve"));
  expect(mockSave).toHaveBeenLastCalledWith([session, exercise, { versionId: "v9", note: null }]);
  fireEvent.press(screen.getByTestId("plan-follow-series"));
  expect(mockSave).toHaveBeenLastCalledWith(null);
});

it("without a network the plan cannot be changed, and it says so", () => {
  onlineManager.setOnline(false);
  show(<EditTrainingPlanScreen />);
  expect(screen.getByTestId("needs-connection")).toBeTruthy();
  fireEvent.press(screen.getByTestId("plan-remove-0"));
  expect(mockSave).not.toHaveBeenCalled();
});

it("an exercise needs a title, and is sent with its photo", async () => {
  show(<WriteExerciseScreen />);
  fireEvent.press(screen.getByTestId("save-exercise"));
  expect(screen.getByTestId("field-error-title")).toBeTruthy();
  expect(mockWrite).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByTestId("field-title"), " Triangeln ");
  fireEvent.changeText(screen.getByTestId("field-minutes"), "15");
  fireEvent.press(screen.getByTestId("photo-camera"));
  expect(await screen.findByTestId("exercise-photo")).toBeTruthy();
  fireEvent.press(screen.getByTestId("save-exercise"));
  expect(mockWrite).toHaveBeenCalledWith(
    {
      title: "Triangeln",
      instructions: "",
      minutes: 15,
      photo: { uri: "file:///p.jpg", width: 40, height: 30 },
    },
    expect.anything(),
  );
});
