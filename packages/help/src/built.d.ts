// SPDX-License-Identifier: AGPL-3.0-only
// The type of `@laganda/help/built`. The value is dist/help.json, written by
// the build (the web's next.config.ts runs it); there is nothing else to load.

import type { HelpBuild } from "./types.ts";

declare const built: HelpBuild;
export default built;
