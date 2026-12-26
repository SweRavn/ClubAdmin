// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles in the app (P3.23): the profile's kinds and details in
// the activity form, someone moved to another part, and a member's detail
// saved with one tap.
import { withFallback } from "@laganda/i18n";
import type { ProfileField } from "@laganda/shared";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import GroupPartsScreen from "../app/(app)/group-parts/[groupId].tsx";
import GroupProfileScreen from "../app/(app)/group-profile/[groupId].tsx";
import MemberDetailsScreen from "../app/(app)/member-details/[groupId].tsx";
import { ActivityForm } from "./activity-form.tsx";
import { newActivityValues } from "./activity-logic.ts";

const CLUB = "0199a000-0000-7000-8001-000000000002";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const RED = "0199a000-0000-7000-8003-000000000001";
const WHITE = "0199a000-0000-7000-8003-000000000002";
const MEMBERSHIP = "0199a000-0000-7000-8004-000000000001";
const PERSON = "0199a000-0000-7000-8000-000000000001";

jest.mock("expo-router", () => {
  const Stack = Object.assign(() => null, { Screen: () => null });
  return {
    Stack,
    router: { push: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => ({ groupId: "0199a000-0000-7000-8002-000000000001" }),
    useFocusEffect: () => undefined,
  };
});
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "p", stepUp: jest.fn() }),
}));
const mockField = (over: Partial<ProfileField>): ProfileField => ({
  key: "own_shoes",
  name: "Egna skor",
  on: "member",
  type: "yes_no",
  readers: "group",
  choices: [],
  ...over,
});
const mockWilma = {
  id: PERSON,
  displayName: "Wilma",
  givenName: "Wilma",
  familyName: "",
  protected: false,
  picture: null,
};
let mockSource = "above";
jest.mock("../api/queries.ts", () => ({
  useGroup: () => ({
    data: {
      id: GROUP,
      clubId: CLUB,
      name: "P2012",
      sport: "Fotboll",
      canManage: true,
      canManageMembers: true,
      archived: false,
      profile: {
        key: "football",
        id: null,
        name: "Fotboll",
        family: "sport",
        words: { member: null, leader: null, part: null },
        fields: [mockField({})],
        source: mockSource,
        from: { id: CLUB, name: "Fotboll" },
      },
    },
  }),
  useRoster: () => ({
    data: {
      pages: [
        {
          items: [
            {
              person: mockWilma,
              functions: ["member"],
              memberships: [{ id: MEMBERSHIP, function: "member" }],
              fieldValues: { own_shoes: true },
            },
          ],
        },
      ],
    },
  }),
}));
const mockMutate = jest.fn<undefined, [unknown, unknown?]>();
const mockMutation = () => ({ mutate: mockMutate, isPending: false, error: null });
const mockForm = (key: string, name: string, sport: string) => ({ id: null, key, name, sport });
const mockSaveForms = jest.fn();
jest.mock("../api/match-rules.ts", () => ({
  useTeamForms: () => ({
    data: {
      canManage: true,
      source: "group",
      items: [{ format: mockForm("football_7", "Football 7v7", "Football") }],
    },
  }),
  useFormsOfClub: () => ({
    data: {
      items: [
        { format: mockForm("football_7", "Football 7v7", "Football") },
        { format: mockForm("football_9", "Football 9v9", "Football") },
        { format: mockForm("volleyball_4v4_6", "Volleyball", "Volleyball") },
      ],
    },
  }),
  useSetTeamForms: () => ({ mutate: mockSaveForms, isPending: false, error: null }),
}));
jest.mock("../api/profiles.ts", () => ({
  useSetGroupProfile: () => mockMutation(),
  usePutGroupParts: () => mockMutation(),
  usePutMemberFields: () => mockMutation(),
  useActivityProfiles: () => ({
    data: {
      items: [
        { key: "football", id: null, content: { family: "sport", name: "Football" } },
        { key: null, id: CLUB, content: { family: "sport", name: "Boule" } },
      ],
    },
  }),
  useGroupParts: () => ({
    data: {
      parts: [
        {
          id: RED,
          name: "Röda",
          count: 2,
          members: [{ membershipId: MEMBERSHIP, person: mockWilma }],
        },
        { id: WHITE, name: "Vita", count: 0, members: [] },
      ],
      others: [],
      canManage: true,
    },
    dataUpdatedAt: Date.now(),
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

beforeEach(() => mockMutate.mockReset());

it("the form offers the profile's kinds and asks for its details", () => {
  const titles = { training: "Träning", match: "Match", meeting: "Möte", other: "Övrigt" };
  const submit = jest.fn<undefined, [Record<string, unknown>, string[]]>();
  show(
    <ActivityForm
      initial={newActivityValues(new Date("2026-11-26T10:00:00Z"), "Europe/Stockholm", titles)}
      timeZone="Europe/Stockholm"
      locations={[]}
      submitLabel="Skapa"
      busy={false}
      error={null}
      onSubmit={submit}
      profile={{
        kinds: [{ key: "own_grill", name: "Grillkväll", base: "meeting" }],
        fields: [mockField({ key: "own_lane", name: "Bana", on: "activity", type: "number" })],
      }}
    />,
  );
  fireEvent.press(screen.getByTestId("activity-kind-profile.own_grill"));
  expect(screen.getByTestId("field-title").props.value).toBe("Grillkväll");
  fireEvent.changeText(screen.getByTestId("field-detail-own_lane"), "tolv");
  fireEvent.press(screen.getByTestId("activity-submit"));
  expect(screen.getByTestId("field-error-detail-own_lane")).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByTestId("field-detail-own_lane"), "4");
  fireEvent.press(screen.getByTestId("activity-submit"));
  expect(submit.mock.calls[0]?.[0]).toMatchObject({
    kind: "meeting",
    profileKind: "own_grill",
    title: "Grillkväll",
    fields: { own_lane: 4 },
  });
});

it("moves one member to another part and leaves the rest alone", () => {
  show(<GroupPartsScreen />);
  // One in the part is hidden from the reader: only counted.
  expect(screen.getByText("1 till som du inte ser")).toBeTruthy();
  fireEvent.press(screen.getByTestId(`part-member-${PERSON}`));
  fireEvent.press(screen.getByTestId(`part-of-${PERSON}-${WHITE}`));
  expect(mockMutate.mock.calls[0]?.[0]).toEqual({
    parts: [
      { id: RED, name: "Röda", membershipIds: [] },
      { id: WHITE, name: "Vita", membershipIds: [MEMBERSHIP] },
    ],
    withoutPart: [],
  });
});

it("saves a member's choice with one tap", () => {
  show(<MemberDetailsScreen />);
  expect(screen.getByText("Egna skor: Ja")).toBeTruthy();
  fireEvent.press(screen.getByTestId(`member-details-${PERSON}`));
  fireEvent.press(screen.getByTestId("detail-own_shoes-false"));
  expect(mockMutate.mock.calls[0]?.[0]).toEqual({
    membershipId: MEMBERSHIP,
    fields: { own_shoes: false },
  });
});

it("chooses the club's own profile, or the same as above again", () => {
  show(<GroupProfileScreen />);
  expect(screen.getByTestId("group-profile-now")).toHaveTextContent(
    /Fotboll 7 mot 7 \(från Fotboll\)/,
  );
  fireEvent.press(screen.getByTestId(`profile-choice-${CLUB}`));
  expect(mockMutate).toHaveBeenLastCalledWith({ id: CLUB });
  mockSource = "group";
  screen.unmount();
  show(<GroupProfileScreen />);
  fireEvent.press(screen.getByTestId("profile-choice-inherit"));
  expect(mockMutate).toHaveBeenLastCalledWith(null);
});

it("offers the sport's forms, and a tap adds one or takes it away", () => {
  show(<GroupProfileScreen />);
  expect(screen.getByTestId("group-profile-now")).toHaveTextContent(/Fotboll 7 mot 7/);
  expect(screen.queryByTestId("group-form-volleyball_4v4_6")).toBeNull();
  fireEvent.press(screen.getByTestId("group-form-football_9"));
  expect(mockSaveForms).toHaveBeenLastCalledWith([{ key: "football_7" }, { key: "football_9" }]);
  fireEvent.press(screen.getByTestId("group-form-football_7"));
  expect(mockSaveForms).toHaveBeenLastCalledWith([]);
});
