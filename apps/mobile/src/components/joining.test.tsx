// SPDX-License-Identifier: AGPL-3.0-only
// Joining in the app (P3.2, #17): the invitation-link parser, the lookup
// shown before anything is accepted (signing in first when signed out),
// and the administration entries from my permissions.
import { withFallback } from "@clubadmin/i18n";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { IntlProvider } from "use-intl";

import { useAdminEntries } from "./admin-entries.ts";
import { invitationFromUrl, normalizeCode, normalizeToken } from "./invitation-link.ts";
import { InvitationView } from "./invitation-view.tsx";

const mockSignIn = jest.fn();
const mockAccept = jest.fn();
const mockReplace = jest.fn();
let mockStatus = "signedOut";
let mockPermissions: { permissions: string[]; groups: never[] } | undefined;

jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: mockStatus, signIn: mockSignIn, stepUp: jest.fn() }),
}));
jest.mock("expo-router", () => ({
  router: {
    replace: (href: string) => {
      mockReplace(href);
    },
  },
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("../api/watches.ts", () => ({ useWatchUnreadCount: () => ({ data: undefined }) }));
jest.mock("../config.ts", () => ({ appConfig: { authClientId: "app" } }));
jest.mock("../api/queries.ts", () => ({
  useMyPermissions: () => ({ data: mockPermissions, isError: false }),
  useMyClubs: () => ({ data: undefined }),
}));
jest.mock("../api/joining.ts", () => ({
  useInvitationLookup: () => ({
    isError: false,
    data: {
      clubName: "Strandvikens VK",
      groups: [
        {
          groupId: "g1",
          groupName: "F2017",
          role: { id: "r1", templateKey: "participant", names: null },
        },
      ],
      clubRole: null,
    },
  }),
  useAcceptInvitation: () => ({
    mutate: (secret: unknown, options: { onSuccess: (r: unknown) => void }) => {
      mockAccept(secret);
      options.onSuccess({ clubId: "c1", clubName: "Strandvikens VK", alreadyMember: false });
    },
    isPending: false,
    isSuccess: false,
    error: null,
  }),
}));

const wrap = (node: ReactNode) => (
  <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
    {node}
  </IntlProvider>
);

const token = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd";

describe("invitation links", () => {
  it("read the token from the web's link and the app's scheme", () => {
    expect(invitationFromUrl(`https://clubadmin.example/join/${token}`)).toEqual({ token });
    expect(invitationFromUrl(`clubadmin://join/${token}`)).toEqual({ token });
    expect(invitationFromUrl("clubadmin://join/code?code=abcd-efgh")).toEqual({ code: "ABCDEFGH" });
  });

  it("refuse anything else", () => {
    expect(invitationFromUrl("https://clubadmin.example/join/short")).toBeNull();
    expect(invitationFromUrl(`https://clubadmin.example/other/${token}`)).toBeNull();
    expect(invitationFromUrl(`https://clubadmin.example/join/${token}/more`)).toBeNull();
    expect(invitationFromUrl("clubadmin://join/code?code=ABCDEFG0")).toBeNull();
    expect(invitationFromUrl("not a url")).toBeNull();
  });

  it("normalise typed codes without look-alikes", () => {
    expect(normalizeCode(" abcd efgh ")).toBe("ABCDEFGH");
    expect(normalizeCode("ABCDEFG1")).toBeNull();
    expect(normalizeCode("ABC")).toBeNull();
    expect(normalizeToken(`${token}!`)).toBeNull();
  });
});

describe("an invitation in the app", () => {
  beforeEach(() => {
    mockSignIn.mockReset();
    mockAccept.mockReset();
    mockReplace.mockReset();
  });

  it("shows what it gives before anything is accepted", () => {
    mockStatus = "signedIn";
    render(wrap(<InvitationView secret={{ token }} />));
    expect(screen.getByText("Inbjudan till Strandvikens VK")).toBeTruthy();
    expect(screen.getByText(/F2017/)).toBeTruthy();
    expect(mockAccept).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("invitation-accept"));
    expect(mockAccept).toHaveBeenCalledWith({ token });
    expect(mockReplace).toHaveBeenCalledWith("/clubs/c1");
  });

  it("signs in first when signed out, and accepts only after a login", async () => {
    mockStatus = "signedOut";
    mockSignIn.mockResolvedValueOnce("cancelled").mockResolvedValueOnce("success");
    render(wrap(<InvitationView secret={{ code: "ABCDEFGH" }} />));
    fireEvent.press(screen.getByTestId("invitation-sign-in"));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledTimes(1));
    expect(mockAccept).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("invitation-sign-in"));
    await waitFor(() => expect(mockAccept).toHaveBeenCalledWith({ code: "ABCDEFGH" }));
  });
});

describe("administration entries for members and joining", () => {
  function Entries() {
    const { entries } = useAdminEntries("c1");
    return wrap(
      <>
        {entries.map((e) => (
          <IntlText key={e.key} id={e.key} />
        ))}
      </>,
    );
  }
  function IntlText({ id }: { id: string }) {
    return <Text testID={`entry-${id}`}>{id}</Text>;
  }

  it("come from my permissions", () => {
    mockPermissions = { permissions: ["club.members.read", "club.invitations.manage"], groups: [] };
    render(wrap(<Entries />));
    expect(screen.getByTestId("entry-members")).toBeTruthy();
    expect(screen.getByTestId("entry-invitations")).toBeTruthy();
    expect(screen.queryByTestId("entry-join-requests")).toBeNull();
    expect(screen.queryByTestId("entry-roles")).toBeNull();
  });
});
