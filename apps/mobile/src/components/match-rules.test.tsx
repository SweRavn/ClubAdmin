// SPDX-License-Identifier: AGPL-3.0-only
// The rules at hand (P3.24): a form's card without a network, searched, the
// club's words on it, and the coach choosing the team's forms.
import { withFallback } from "@laganda/i18n";
import { shippedMatchFormat } from "@laganda/shared";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import MatchRulesScreen from "../app/(app)/match-rules/[groupId].tsx";

const mockId = "0199a000-0000-7000-8023-000000000001";
let mockFormat: string | undefined;
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => null, { Screen: () => null }),
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ groupId: mockId, format: mockFormat }),
}));
jest.mock("../api/queries.ts", () => ({
  useGroup: () => ({ data: { id: mockId, clubId: mockId, name: "F2017" } }),
}));
const mockSave = jest.fn();
let mockTeam: { data?: unknown; isPending: boolean };
jest.mock("../api/match-rules.ts", () => ({
  useTeamForms: () => mockTeam,
  useSetTeamForms: () => ({ mutate: mockSave, isError: false }),
  useRuleNote: () => ({ data: undefined }),
}));

const form = (key: string, note: string | null = null) => ({
  format: { id: null, key, ...shippedMatchFormat(key)!.format },
  note,
});
const show = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" messages={withFallback("sv")} timeZone="Europe/Stockholm">
        <MatchRulesScreen />
      </IntlProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockFormat = undefined;
  mockTeam = { isPending: true };
});

it("the match's form is there without anything fetched", () => {
  mockFormat = "volleyball_4v4_5";
  show();
  expect(screen.getByText("4 mot 4 nivå 5")).toBeTruthy();
  expect(screen.getByText("200 cm")).toBeTruthy();
  expect(screen.getByTestId("rules-news")).toBeTruthy();
  expect(screen.getByTestId("rule-source")).toHaveTextContent(/Kontrollerad 23 december 2026/);
  expect(screen.queryByTestId("team-forms")).toBeNull();
});

it("a word finds its rules, and says when there are none", () => {
  mockFormat = "volleyball_4v4_5";
  show();
  const search = screen.getByLabelText("Sök i reglerna");
  fireEvent.changeText(search, "studsa");
  expect(screen.getByTestId("rules-bounce")).toBeTruthy();
  expect(screen.queryByTestId("rules-winning")).toBeNull();
  fireEvent.changeText(search, "offside");
  expect(screen.getByText("Ingen regel innehåller det ordet.")).toBeTruthy();
});

it("the team's first form shows first, with the club's words, and a tap shows another", () => {
  mockTeam = {
    isPending: false,
    data: {
      items: [
        form("volleyball_4v4_5", "Vi spelar tre mot tre vid sjukdom."),
        form("volleyball_4v4_4"),
      ],
      canManage: false,
    },
  };
  show();
  expect(screen.getByText("Vi spelar tre mot tre vid sjukdom.")).toBeTruthy();
  fireEvent.press(screen.getByTestId("rules-team-volleyball_4v4_4"));
  expect(screen.queryByTestId("rule-note")).toBeNull();
  expect(screen.getByText(/får medalj/)).toBeTruthy();
});

it("a coach adds a form, makes it the first, and removes one", () => {
  mockTeam = { isPending: false, data: { items: [], canManage: true } };
  show();
  fireEvent.press(screen.getByTestId("rules-form-volleyball_4v4_4"));
  fireEvent.press(screen.getByTestId("team-form-add"));
  expect(mockSave).toHaveBeenLastCalledWith([{ key: "volleyball_4v4_4" }]);
  screen.unmount();

  mockTeam = {
    isPending: false,
    data: { items: [form("volleyball_4v4_5"), form("volleyball_4v4_4")], canManage: true },
  };
  show();
  expect(screen.queryByTestId("team-form-first")).toBeNull();
  fireEvent.press(screen.getByTestId("rules-team-volleyball_4v4_4"));
  fireEvent.press(screen.getByTestId("team-form-first"));
  expect(mockSave).toHaveBeenLastCalledWith([
    { key: "volleyball_4v4_4" },
    { key: "volleyball_4v4_5" },
  ]);
  fireEvent.press(screen.getByTestId("team-form-remove"));
  expect(mockSave).toHaveBeenLastCalledWith([{ key: "volleyball_4v4_5" }]);
});
