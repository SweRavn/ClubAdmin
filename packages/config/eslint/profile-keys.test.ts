// SPDX-License-Identifier: AGPL-3.0-only
import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import { noProfileKeys } from "./profile-keys.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module" } });

ruleTester.run("no-profile-keys", noProfileKeys, {
  valid: [
    'if (profile.tools.includes("playing_time")) show();',
    'const reference = { profile: { key: "football" } };',
    // A pitch is not a profile.
    'const goal = format.pitch === "football";',
    "if (profile.key === chosen.key) mark();",
    'if (profile.key === "own_boule") mark();',
  ],
  invalid: [
    {
      code: 'if (profile.key === "football") show();',
      errors: [{ messageId: "key", data: { name: "football" } }],
    },
    { code: 'if ("floorball" !== group.profileKey) show();', errors: [{ messageId: "key" }] },
    { code: 'switch (profile.key) { case "handball": show(); }', errors: [{ messageId: "key" }] },
    {
      code: 'const team = ["football", "handball"].includes(profile.key);',
      errors: [{ messageId: "key" }],
    },
  ],
});
