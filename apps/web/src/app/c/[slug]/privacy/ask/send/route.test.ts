// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "../../../../../../server/api.ts";
import { siteOrigin } from "../../../../../../server/http.ts";
import { POST } from "./route.ts";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("../../../../../../server/api.ts", () => ({ apiFetch: vi.fn() }));
vi.mock("../../../../../../server/http.ts", () => ({
  siteOrigin: () => "https://laganda.example",
  formText: (form: FormData, name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  },
}));

const FIELDS = { kind: "access", email: "someone@example.test", text: "What do you know?" };
const send = (
  fields: Record<string, string> = FIELDS,
  origin: string | null = siteOrigin(),
  lang = "",
) =>
  POST(
    new Request(`https://laganda.example/c/svk/privacy/ask/send${lang}`, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: {
        ...(origin ? { origin } : {}),
        cookie: "x=secret",
        "x-forwarded-for": "192.0.2.1",
      },
    }),
    { params: Promise.resolve({ slug: "svk" }) },
  );
const answer = (status: number, body: unknown = {}) =>
  vi.mocked(apiFetch).mockImplementation(() => Promise.resolve(Response.json(body, { status })));

beforeEach(() => answer(201, { reference: "AB12CD34", dueAt: "2027-01-26T10:00:00Z" }));
afterEach(() => vi.clearAllMocks());

describe("a visitor's question about personal data", () => {
  it("goes on without a login; the way back has the reference and nothing they wrote", async () => {
    const res = await send(FIELDS, siteOrigin(), "?lang=nb");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/c/svk/privacy/ask?reference=AB12CD34&lang=nb");
    expect(res.headers.get("set-cookie")).toBeNull();
    const [path, session, options] = vi.mocked(apiFetch).mock.calls[0]!;
    expect([path, session]).toEqual(["/api/v1/public/clubs/svk/privacy", null]);
    expect(options).toMatchObject({
      challenge: "unavailable",
      forwardedFor: "192.0.2.1",
      headers: { "accept-language": "nb" },
    });
    expect(JSON.parse(options!.body as string)).toEqual({ ...FIELDS, aboutContact: false });
  });

  it("another site cannot make its visitors ask", async () => {
    expect((await send(FIELDS, "https://evil.example")).status).toBe(403);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("an address or a language with more in it than that goes nowhere", async () => {
    for (const email of [
      "a@example.test\r\nBcc: b@example.test",
      "a@example.test,b@example.test",
    ]) {
      const res = await send({ ...FIELDS, email });
      expect(res.headers.get("location")).toBe("/c/svk/privacy/ask?answer=invalid");
    }
    expect(apiFetch).not.toHaveBeenCalled();
    const res = await send(FIELDS, siteOrigin(), "?lang=sv%0d%0aX-Evil:1");
    expect(res.headers.get("location")).toBe("/c/svk/privacy/ask?reference=AB12CD34");
    expect(vi.mocked(apiFetch).mock.calls[0]![2]!.headers).toMatchObject({ "accept-language": "" });
  });

  it("says when there were too many and when it did not work", async () => {
    const where = async () => (await send()).headers.get("location");
    answer(429);
    expect(await where()).toBe("/c/svk/privacy/ask?answer=many");
    answer(404);
    expect(await where()).toBe("/c/svk/privacy/ask?answer=failed");
  });
});
