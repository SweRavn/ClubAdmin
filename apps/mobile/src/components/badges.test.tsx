// SPDX-License-Identifier: AGPL-3.0-only
// Badges in the app (P3.23 part C): a whole patrol at once, taking back, and
// a person's own on their page.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import GroupBadgesScreen from "../app/(app)/group-badges/[groupId].tsx";
import { PersonBadges } from "./person-badges.tsx";

const mockId = "0199a000-0000-7000-8002-000000000012";
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => null, { Screen: () => null }),
  useLocalSearchParams: () => ({ groupId: mockId }),
  useFocusEffect: () => undefined,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "p", stepUp: jest.fn() }),
}));
const mockPerson = (id: string, givenName: string) => ({
  person: {
    id,
    displayName: givenName,
    givenName,
    familyName: "",
    protected: false,
    picture: null,
  },
});
const mockBadge = { id: "b1", name: "Knopar", description: "Pålstek", archived: false };
const mockGive = jest.fn();
const mockTakeBack = jest.fn();
let mockItems: unknown[] = [];
jest.mock("../api/profiles.ts", () => ({
  useGroupParts: () => ({
    data: {
      parts: [
        {
          id: "bever",
          name: "Bävern",
          members: [mockPerson("1", "Alva"), mockPerson("2", "Bo"), mockPerson("3", "Cleo")],
        },
      ],
      others: [mockPerson("4", "Aron")],
    },
  }),
}));
jest.mock("../api/badges.ts", () => ({
  useGroupBadges: () => ({
    data: {
      badges: [mockBadge],
      people: [
        { ...mockPerson("1", "Alva"), awards: [] },
        { ...mockPerson("2", "Bo"), awards: [] },
        {
          ...mockPerson("3", "Cleo"),
          awards: [{ id: "a3", badgeId: "b1", awardedOn: "2026-05-01" }],
        },
        { ...mockPerson("4", "Aron"), awards: [] },
      ],
      hidden: 1,
      offered: true,
    },
    dataUpdatedAt: Date.now(),
  }),
  useGiveBadge: () => ({ mutate: mockGive, isPending: false, error: null }),
  useTakeBackBadge: () => ({ mutate: mockTakeBack, isPending: false, error: null }),
  usePersonBadges: () => ({ data: { items: mockItems } }),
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

beforeEach(() => jest.clearAllMocks());

it("gives a badge to those in a patrol who do not have it", () => {
  show(<GroupBadgesScreen />);
  expect(screen.queryByTestId("give-badge")).toBeNull();
  fireEvent.press(screen.getByTestId("badge-b1"));
  expect(screen.getByText("1 medlem visas inte för dig")).toBeTruthy();
  fireEvent(screen.getByTestId("everyone-Bävern"), "valueChange", true);
  fireEvent.press(screen.getByText("Dela ut till 2 personer"));
  expect(mockGive).toHaveBeenCalledWith(
    expect.objectContaining({ badgeId: "b1", personIds: ["1", "2"] }),
    expect.anything(),
  );
});

it("takes back a mistake", () => {
  show(<GroupBadgesScreen />);
  fireEvent.press(screen.getByTestId("badge-b1"));
  fireEvent.press(screen.getByLabelText("Ta tillbaka Knopar från Cleo"));
  expect(mockTakeBack).toHaveBeenCalledWith("a3");
});

it("a person's badges, and nothing when there are none", () => {
  const { unmount } = show(<PersonBadges personId="1" clubId={mockId} />);
  expect(screen.queryByText("Märken")).toBeNull();
  unmount();
  mockItems = [{ id: "a1", badge: mockBadge, awardedOn: "2026-05-01" }];
  show(<PersonBadges personId="1" clubId={mockId} />);
  expect(screen.getByText("Knopar")).toBeTruthy();
  expect(screen.getByText("1 maj 2026")).toBeTruthy();
});
