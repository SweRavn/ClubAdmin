// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LinkRows, MoreMenu, PhoneBar, Tabs } from "./links.tsx";

describe("Tabs", () => {
  const items = [
    { key: "a", href: "/a", label: "A", current: true },
    { key: "b", href: "/b", label: "B" },
  ];
  it("are links that say which one is current", () => {
    const html = renderToStaticMarkup(<Tabs label="Parts" items={items} />);
    expect(html).toContain('<nav aria-label="Parts" class="tabs">');
    expect(html).toContain('<a href="/a" aria-current="page">A</a><a href="/b">B</a>');
  });
  it("show nothing when there is nothing to choose", () => {
    expect(renderToStaticMarkup(<Tabs label="Parts" items={items.slice(0, 1)} />)).toBe("");
  });
});

describe("LinkRows", () => {
  it("is a list of links with a hint", () => {
    const html = renderToStaticMarkup(
      <LinkRows items={[{ key: "a", href: "/a", label: "A", hint: "About A" }]} />,
    );
    expect(html).toContain('<a class="rowlink" href="/a">A</a>');
    expect(html).toContain("About A");
    expect(renderToStaticMarkup(<LinkRows items={[]} />)).toBe("");
  });
});

describe("MoreMenu", () => {
  it("opens the browser's own popover and leaves out what is not for the viewer", () => {
    const html = renderToStaticMarkup(
      <MoreMenu label="More" items={[{ key: "a", href: "/a", label: "A" }, null, false]} />,
    );
    expect(html).toMatch(/<button type="button" popover[tT]arget="more"/);
    expect(html).toMatch(/<ul id="more" popover="auto"/);
    expect(html.match(/<li>/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<MoreMenu label="More" items={[null]} />)).toBe("");
  });
});

describe("PhoneBar", () => {
  const bar = (current: boolean) =>
    renderToStaticMarkup(
      <PhoneBar
        label="Shortcuts"
        items={[{ key: "home", href: "/", label: "Home", current: !current }]}
        more={{ label: "More", opens: "menu", current }}
      />,
    );
  it("has links to the places, and opens the menu named", () => {
    expect(bar(false)).toContain('<nav aria-label="Shortcuts" class="phonebar">');
    expect(bar(false)).toMatch(/<a href="\/" class="i-home" aria-current="page"[^>]*>Home<\/a>/);
    expect(bar(false)).toMatch(/popover[tT]arget="menu" class="i-more" data-testid="tab-more"/);
  });
  it("says that the page is one of those in the menu", () => {
    expect(bar(true)).toMatch(/class="i-more" aria-current="true"/);
    expect(bar(true)).not.toContain('aria-current="page"');
  });
});
