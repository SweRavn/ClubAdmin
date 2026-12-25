// SPDX-License-Identifier: AGPL-3.0-only
// A download that needs a recent login (SEC-004): back to its page, from
// there to a new login, and on to the same file.
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("./api.ts", () => ({ apiFetch }));
vi.mock("./sessions.ts", () => ({
  loadSession: () => Promise.resolve({ record: {} }),
  freshSession: (session: unknown) => Promise.resolve(session),
}));

import { GET } from "../app/(app)/clubs/[clubId]/members/exports/[exportId]/download/route.ts";
import { downloadAgain, idParam, loginAgainPath } from "./return-to.ts";

const CLUB = "01900000-0000-7000-8000-000000000001";
const EXPORT = "01900000-0000-7000-8000-000000000002";
const PAGE = `/clubs/${CLUB}/members/exports`;

const download = async () => {
  const res = await GET(new NextRequest(`https://web.test${PAGE}/${EXPORT}/download`), {
    params: Promise.resolve({ clubId: CLUB, exportId: EXPORT }),
  });
  const url = new URL(res.headers.get("location")!, "https://web.test");
  return { status: res.status, url, path: `${url.pathname}${url.search}` };
};

describe("downloading the register with an old login", () => {
  afterEach(() => apiFetch.mockReset());

  it("goes back to the page, which knows the file", async () => {
    apiFetch.mockResolvedValue(
      Response.json(
        {
          type: "https://x.test/problems#reauthentication-required",
          detail: "recent_auth_required",
        },
        { status: 403 },
      ),
    );
    expect((await download()).path).toBe(
      `${PAGE}?error=reauthentication_required&export=${EXPORT}`,
    );
    apiFetch.mockResolvedValue(Response.json({ url: "https://s3.test/file" }));
    expect((await download()).url.href).toBe("https://s3.test/file");
  });

  it("logs in again and returns to the page that starts the download", () => {
    const back = downloadAgain(PAGE, EXPORT);
    const login = new URL(loginAgainPath(back, false), "https://web.test");
    expect(login.pathname).toBe("/auth/login/start");
    expect(login.searchParams.get("reauthenticate")).toBe("1");
    const returned = new URL(login.searchParams.get("returnTo")!, "https://web.test");
    expect(returned.pathname).toBe(PAGE);
    expect(idParam(returned.searchParams.get("download")!)).toBe(EXPORT);
    expect(loginAgainPath(back, true)).toMatch(/^[/]login[?]reauthenticate=1&.*&mfa=1$/);
    expect(loginAgainPath("//evil.test", false)).toBe(
      "/auth/login/start?reauthenticate=1&returnTo=%2F",
    );
    for (const value of [undefined, "", "x", `${EXPORT}"`, [EXPORT]]) {
      expect(idParam(value)).toBeNull();
    }
  });
});
