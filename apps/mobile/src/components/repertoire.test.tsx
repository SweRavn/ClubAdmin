// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire in the app (P3.23 part B): the programme with its sheet music,
// changing the order, and searching the group's works.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import ActivityWorksScreen from "../app/(app)/activity-works/[activityId].tsx";
import GroupWorksScreen from "../app/(app)/group-works/[groupId].tsx";
import { ActivityProgramme } from "./repertoire.tsx";

const mockId = "0199a000-0000-7000-8023-000000000001";
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => null, { Screen: () => null }),
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ activityId: mockId, groupId: mockId }),
  useFocusEffect: () => undefined,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "p", stepUp: jest.fn() }),
}));
jest.mock("../cache/sheet-music.ts", () => ({
  sheetFiles: (documents: { id: string; versionId: string | null }[]) =>
    documents.filter((d) => d.versionId),
}));
jest.mock("../api/queries.ts", () => ({
  useGroup: () => ({ data: { id: mockId, clubId: mockId, name: "Strandkören" } }),
  useActivity: () => ({
    data: { id: mockId, title: "Sommarkonsert", canManage: true, groups: [{ id: mockId }] },
  }),
}));
const mockWork = (n: number, title: string, composer: string | null = null) => ({
  id: `0199a000-0000-7000-8024-00000000000${n}`,
  groupId: mockId,
  title,
  composer,
  arranger: null,
  minutes: 4,
  notes: null,
  archived: false,
  documents: n === 1 ? [{ id: "d1", name: "Aftonen.pdf", versionId: "v1" }] : [],
});
const mockWorks = [
  mockWork(1, "Aftonen", "Hugo Alfvén"),
  mockWork(2, "Locus iste", "Anton Bruckner"),
  ...[3, 4, 5, 6, 7, 8, 9].map((n) => mockWork(n, `Visa ${n}`)),
  { ...mockWork(1, "Psalm"), id: "0199a000-0000-7000-8024-000000000010", documents: [] },
];
const mockSave = jest.fn();
const mockOpen = jest.fn();
jest.mock("../api/repertoire.ts", () => ({
  useActivityWorks: () => ({
    data: {
      items: [
        { work: mockWorks[0], note: "A cappella" },
        { work: mockWorks[1], note: null },
      ],
    },
  }),
  useGroupWorks: () => ({
    data: { canManage: true, items: mockWorks },
    dataUpdatedAt: Date.now(),
  }),
  usePutActivityWorks: () => ({ mutate: mockSave, isPending: false, error: null }),
  useSheetMusic: () => ({
    open: { mutate: mockOpen, isError: false },
    kept: () => true,
  }),
}));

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
const row = (n: number, note: string | null = null) => ({ workId: mockWorks[n]!.id, note });

beforeEach(() => jest.clearAllMocks());

it("the programme shows the order, and a tap opens the sheet music", () => {
  show(<ActivityProgramme activityId={mockId} clubId={mockId} offered canManage={false} />);
  expect(screen.getByText("Program · 8 min")).toBeTruthy();
  expect(screen.getByText("1. Aftonen")).toBeTruthy();
  expect(screen.getByText("Hugo Alfvén · 4 min")).toBeTruthy();
  expect(screen.getByText("A cappella")).toBeTruthy();
  expect(screen.getByText("Sparad på telefonen")).toBeTruthy();
  expect(screen.queryByTestId("edit-programme")).toBeNull();
  fireEvent.press(screen.getByTestId("sheet-d1"));
  expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "d1" }));
});

it("one tap moves a work, takes it out or adds one, and keeps the notes", () => {
  show(<ActivityWorksScreen />);
  fireEvent.press(screen.getByLabelText("Flytta ner Aftonen"));
  expect(mockSave).toHaveBeenLastCalledWith([row(1), row(0, "A cappella")]);
  fireEvent.press(screen.getByLabelText("Ta bort Locus iste ur programmet"));
  expect(mockSave).toHaveBeenLastCalledWith([row(0, "A cappella")]);
  // The same work may come twice.
  fireEvent.press(screen.getByTestId(`programme-add-${mockWorks[0]!.id}`));
  expect(mockSave).toHaveBeenLastCalledWith([row(0, "A cappella"), row(1), row(0)]);
});

it("the repertoire is searched by title and composer", () => {
  show(<GroupWorksScreen />);
  fireEvent.changeText(screen.getByLabelText("Sök verk"), "bruckner");
  expect(screen.getByText("Locus iste")).toBeTruthy();
  expect(screen.queryByText("Aftonen")).toBeNull();
});
