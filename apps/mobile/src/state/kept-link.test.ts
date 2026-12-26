// SPDX-License-Identifier: AGPL-3.0-only
import { keepLink, pathOfLink, takeLink } from "./kept-link.ts";

const TOKEN = "secretsecretsecretsecret";

describe("a link that waits for production", () => {
  it.each([
    [`https://example.org/join/${TOKEN}`, `/join/${TOKEN}`],
    [`https://example.org/join/${TOKEN}/`, `/join/${TOKEN}`],
    [`laganda://join/${TOKEN}`, `/join/${TOKEN}`],
    [`laganda:///join/${TOKEN}`, `/join/${TOKEN}`],
    ["laganda://join/code?code=ABCD2345", "/join/code?code=ABCD2345"],
    ["laganda://auth/callback?code=x&state=y", "/auth/callback?code=x&state=y"],
    ["laganda://", "/"],
    ["https://example.org", "/"],
    ["/activities/1", "/activities/1"],
    ["nothing", null],
  ])("%s is %s in the app", (link, path) => {
    expect(pathOfLink(link)).toBe(path);
  });

  it("is given once, and not when it is old", async () => {
    await keepLink("/a", 0);
    expect(await takeLink(() => true, 60_000)).toBe("/a");
    expect(await takeLink(() => true, 60_000)).toBeNull();
    await keepLink("/b", 0);
    expect(await takeLink(() => true, 11 * 60_000)).toBeNull();
    expect(await takeLink(() => true, 0)).toBeNull();
  });

  it("stays when it cannot be opened yet", async () => {
    await keepLink("/activities/1", 0);
    expect(await takeLink((path) => path.startsWith("/join/"), 0)).toBeNull();
    expect(await takeLink(() => true, 0)).toBe("/activities/1");
  });
});
