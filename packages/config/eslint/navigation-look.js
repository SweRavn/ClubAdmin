// SPDX-License-Identifier: AGPL-3.0-only
// laganda/navigation-look: what a link or button looks like says what it does
// (ADR 0055, rule 12). The looks are the components and class names of
// @laganda/ui/links; an underline, a hand-made button or one of the raw
// classes anywhere else would be a look of its own.

/** Web files that keep a look of their own: the public club pages have the club's theme. */
export const NAVIGATION_LOOK_EXEMPT = [
  "apps/web/src/app/c/**",
  "apps/web/src/components/public-site.tsx",
  "apps/web/src/components/public-posts.tsx",
  "packages/ui/src/links.tsx",
  "**/*.test.{ts,tsx}",
];

/** Not converted yet. The list may only get shorter (navigation-look.test.ts). */
export const NAVIGATION_LOOK_UNCONVERTED = [
  "apps/web/src/app/(app)/groups/[groupId]/edit/page.tsx",
  "apps/web/src/app/(app)/groups/[groupId]/manage/page.tsx",
  "apps/web/src/app/(app)/groups/[groupId]/page.tsx",
  "apps/web/src/app/(app)/groups/[groupId]/profile/page.tsx",
  "apps/web/src/app/(app)/groups/[groupId]/rules/page.tsx",
];

const UNDERLINE = /^(?:[a-z-]+:)*underline(?:-offset-.+)?$/;
const RAW = new Set([
  "btn",
  "btn-primary",
  "btn-quiet",
  "opener",
  "fold",
  "tlink",
  "rowlink",
  "golink",
  "backlink",
]);
const PRESSED = new Set(["a", "button", "summary"]);

const isClassName = (node) =>
  node.type === "JSXAttribute" && /^(?:className|\w+Class(?:Name)?)$/.test(String(node.name.name));

/** The attribute the string belongs to, if it is a class name's. */
function classAttribute(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (n.type === "JSXAttribute") return isClassName(n) ? n : null;
    if (n.type === "JSXElement" || n.type === "CallExpression") return null;
  }
  return null;
}

/** @type {import("eslint").Rule.RuleModule} */
export const navigationLook = {
  meta: {
    type: "problem",
    docs: { description: "Links and buttons look what they are: @laganda/ui/links" },
    messages: {
      underline:
        "No underline of its own: TextLink in a text, else LinkButton, RowLink, GoLink or BackLink from @laganda/ui/links (ADR 0055, rule 12).",
      raw: "Use the component or class name from @laganda/ui/links, not the class '{{name}}' (ADR 0055, rule 12).",
      button:
        "A button by hand: use LinkButton, buttonClass, secondaryButtonClass or quietButtonClass from @laganda/ui/links (ADR 0055, rule 12).",
      row: "A RowLink is the link of a list's row: put it in an <li>, or use GoLink, TextLink or BackLink (ADR 0055, rule 12).",
    },
    schema: [],
  },
  create(context) {
    const check = (node, text) => {
      const tokens = text.split(/\s+/).filter(Boolean);
      const attribute = classAttribute(node);
      // One word alone outside a class name is a word (a mark in a text editor).
      if ((attribute || tokens.length > 1) && tokens.some((t) => UNDERLINE.test(t))) {
        context.report({ node, messageId: "underline" });
        return;
      }
      if (!attribute) return;
      const raw = tokens.find((t) => RAW.has(t));
      if (raw) {
        context.report({ node, messageId: "raw", data: { name: raw } });
        return;
      }
      const tag = attribute.parent.name;
      if (tag.type !== "JSXIdentifier" || !PRESSED.has(tag.name)) return;
      const padded = tokens.some((t) => /^px-/.test(t));
      // A round one is a mark one switches on and off (a reaction), not a button.
      if (tokens.includes("rounded-full")) return;
      if (padded && (tokens.includes("border-border") || tokens.includes("bg-accent"))) {
        context.report({ node, messageId: "button" });
      }
    };
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "RowLink") return;
        for (let n = node.parent.parent; n; n = n.parent) {
          if (n.type === "JSXElement" && n.openingElement.name.name === "li") return;
        }
        context.report({ node, messageId: "row" });
      },
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? "");
      },
    };
  },
};
