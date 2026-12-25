// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "../../../../../server/api.ts";
import { siteOrigin } from "../../../../../server/http.ts";
import { POST } from "./route.ts";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("../../../../../server/api.ts", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../../../server/http.ts", () => ({
  siteOrigin: () => "https://laganda.example",
  formText: (form: FormData, name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  },
}));

const picture = "01900000-0000-7000-8000-000000000001";
const send = (fields: Record<string, string>, origin: string | null = siteOrigin(), lang = "") => {
  const body = new URLSearchParams(fields);
  return POST(
    new Request(`https://laganda.example/c/svk/report/send${lang}`, {
      method: "POST",
      body,
      headers: {
        ...(origin ? { origin } : {}),
        cookie: "x=secret",
        "x-forwarded-for": "192.0.2.1",
      },
    }),
    { params: Promise.resolve({ slug: "svk" }) },
  );
};
const answer = (status: number, body: unknown = {}) =>
  vi.mocked(apiFetch).mockResolvedValue(Response.json(body, { status }));
const FIELDS = { post: "vi-vann", picture, reason: "me_or_my_child", message: "" };

beforeEach(() => void answer(200, { hidden: true }));
afterEach(() => vi.clearAllMocks());

describe("a visitor's report", () => {
  it("goes on without a login, and comes back to the page with an answer", async () => {
    const res = await send(FIELDS, siteOrigin(), "?lang=nb");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/c/svk/report?answer=hidden&lang=nb&post=vi-vann");
    expect(res.headers.get("set-cookie")).toBeNull();
    const [path, session, options] = vi.mocked(apiFetch).mock.calls[0]!;
    expect([path, session]).toEqual(["/api/v1/public/clubs/svk/reports", null]);
    expect(options).toMatchObject({ challenge: "unavailable", forwardedFor: "192.0.2.1" });
    expect(JSON.parse(options!.body as string)).toEqual({
      postSlug: "vi-vann",
      pictureId: picture,
      reason: "me_or_my_child",
      message: null,
    });
  });

  it("another site cannot make its visitors report", async () => {
    expect((await send(FIELDS, "https://evil.example")).status).toBe(403);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("says when it is gone, when there were too many, and when it is not filled in", async () => {
    const where = async (fields = FIELDS) => (await send(fields)).headers.get("location");
    answer(404);
    expect(await where()).toBe("/c/svk/report?answer=gone");
    answer(429);
    expect(await where()).toContain("answer=many&post=vi-vann");
    vi.mocked(apiFetch).mockClear();
    expect(await where({ ...FIELDS, reason: "spam" })).toBe("/c/svk/report?answer=failed");
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
