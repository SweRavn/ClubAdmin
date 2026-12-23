// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync } from "node:fs";

/** The shipped activity profiles, by their files. */
const PROFILE_KEYS = new Set(
  readdirSync(new URL("../../shared/src/profiles/shipped/", import.meta.url))
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length)),
);
const EQUALITY = new Set(["===", "!==", "==", "!="]);
/** Names a profile or its key: `profile.key`, `group.profileKey`, `profileKey`. */
const PROFILE = /profile|\bkey\b/i;

/**
 * No code asks which activity profile a group has (P3.23, ADR 0073): clubs
 * make their own, so a comparison with a shipped one's key misses them. Ask
 * what the profile has: a word, a kind, a field or a tool.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noProfileKeys = {
  meta: {
    type: "problem",
    docs: { description: "Forbid deciding by an activity profile's key (ask for a tool, P3.23)" },
    schema: [],
    messages: {
      key: "Decides by the activity profile '{{name}}': clubs make their own profiles; ask for a word, kind, field or tool instead (P3.23, ADR 0073).",
    },
  },
  create(context) {
    const keyOf = (node) =>
      node?.type === "Literal" && PROFILE_KEYS.has(node.value) ? node.value : null;
    const names = (node) => PROFILE.test(context.sourceCode.getText(node));
    const report = (node, name) => context.report({ node, messageId: "key", data: { name } });
    return {
      BinaryExpression(node) {
        if (!EQUALITY.has(node.operator)) return;
        const name = keyOf(node.left) ?? keyOf(node.right);
        if (name && names(keyOf(node.left) ? node.right : node.left)) report(node, name);
      },
      SwitchCase(node) {
        const name = keyOf(node.test);
        if (name && names(node.parent.discriminant)) report(node, name);
      },
      // ["football", "handball"].includes(profile.key)
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== "MemberExpression" ||
          callee.property.name !== "includes" ||
          callee.object.type !== "ArrayExpression" ||
          !node.arguments[0] ||
          !names(node.arguments[0])
        ) {
          return;
        }
        const name = callee.object.elements.map(keyOf).find(Boolean);
        if (name) report(node, name);
      },
    };
  },
};
