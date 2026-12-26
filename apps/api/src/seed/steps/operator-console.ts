// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B): the clubs' and applets' numbers, which
// the worker counts at night, and a scheduled job that has been given up on
// (the storage could not be reached), to run again or drop at /ops/jobs. What
// runs is written by the worker when it starts.

import { refreshConsoleNumbers } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const operatorConsoleDemoStep: DemoStep = {
  name: "operator console",
  async run(env) {
    await refreshConsoleNumbers(env.db);
    // Two statements: the second sees the job the first has added.
    await env.admin(
      "SELECT graphile_worker.add_job('members:purge_imports', '{}', job_key := 'demo:failed')",
    );
    await env.admin(`
      UPDATE graphile_worker._private_jobs
      SET attempts = max_attempts, last_error = 'connect ECONNREFUSED 127.0.0.1:3900', key = NULL,
        run_at = now() - interval '5 hours', updated_at = now() - interval '5 hours'
      WHERE key = 'demo:failed'`);
  },
};
