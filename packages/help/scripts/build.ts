// SPDX-License-Identifier: AGPL-3.0-only
// pnpm --filter @laganda/help build

import { writeHelp } from "../src/write.ts";

const problems = writeHelp();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
