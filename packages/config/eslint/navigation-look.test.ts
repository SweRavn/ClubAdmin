// SPDX-License-Identifier: AGPL-3.0-only
import type { Linter } from "eslint";
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { NAVIGATION_LOOK_UNCONVERTED, navigationLook } from "./navigation-look.js";

RuleTester.describe = describe;
RuleTester.it = it;

const languageOptions = {
  parser: tseslint.parser as Linter.Parser,
  parserOptions: { ecmaFeatures: { jsx: true } },
};
const errors = (...ids: string[]) => ids.map((messageId) => ({ messageId }));

new RuleTester({ languageOptions }).run("navigation-look", navigationLook, {
  valid: [
    `<TextLink href="/x">x</TextLink>;`,
    `<button className={buttonClass}>x</button>;`,
    `<button className={\`\${secondaryButtonClass} ml-auto\`}>x</button>;`,
    `<a href="/x" className="flex min-h-11 px-3 hover:bg-surface">x</a>;`,
    `<input className="border border-border px-3" />;`,
    `<button className="rounded-full border border-border px-2">x</button>;`,
    `const mark = "underline";`,
    `const kind = "opener";`,
    `<ul>{rows.map((r) => <li key={r}><p><RowLink href={r}>x</RowLink></p></li>)}</ul>;`,
  ],
  invalid: [
    { code: `<a className="text-accent underline">x</a>;`, errors: errors("underline") },
    { code: `<a className={on ? "font-bold" : "underline"}>x</a>;`, errors: errors("underline") },
    { code: `<span className="hover:underline">x</span>;`, errors: errors("underline") },
    { code: `const link = "text-accent underline-offset-2";`, errors: errors("underline") },
    { code: `<a className="btn">x</a>;`, errors: errors("raw") },
    { code: `<li className={\`rowlink \${x}\`}>x</li>;`, errors: errors("raw") },
    {
      code: `<a className="rounded-md border border-border px-3 py-1">x</a>;`,
      errors: errors("button"),
    },
    { code: `<button className="bg-accent px-4">x</button>;`, errors: errors("button") },
    { code: `<p><RowLink href="/a">x</RowLink></p>;`, errors: errors("row") },
  ],
});

it("every page follows the rule", () => {
  expect(NAVIGATION_LOOK_UNCONVERTED).toEqual([]);
});
