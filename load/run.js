// SPDX-License-Identifier: AGPL-3.0-only
// The load test (P3.16, load/README.md): the scenarios at a fixed
// arrival rate, thresholds from docs/performance.md, and a summary per
// route. Run through `pnpm load:run` (load/run.sh), which writes the users
// file and starts k6.

import {
  attendance,
  chat,
  checkRush,
  listen,
  prepareAccounting,
  prepareReport,
  prepareRush,
  sharedReport,
  signUp,
  sundayEvening,
  treasurer,
} from "./scenarios.js";
import { BUDGETS, FACTOR, RATE, ROUTES, users } from "./lib.js";

export { attendance, chat, listen, sharedReport, signUp, sundayEvening, treasurer };

const DURATION = __ENV.DURATION || "2m";
const LISTENERS = Number(__ENV.LISTENERS || "100");
const per = (n) => Math.max(1, Math.round(n * RATE));

const rate = (exec, perSecond, vus, extra = {}) => ({
  executor: "constant-arrival-rate",
  exec,
  rate: per(perSecond),
  timeUnit: "1s",
  duration: DURATION,
  preAllocatedVUs: vus,
  maxVUs: vus * 4,
  ...extra,
});

/** Seconds in a duration such as "2m" or "90s". */
const seconds = (d) => {
  const m = /^(\d+)(s|m|h)$/.exec(d);
  if (!m) return 120;
  return Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]];
};

export const options = {
  scenarios: {
    // Sunday evening: families open the app and answer next week.
    sunday: rate("sundayEvening", 20, 40),
    // Match day: leaders record attendance, members write in team chats,
    // and the busy channel's members listen on WebSockets.
    attendance: rate("attendance", 3, 10),
    chat: rate("chat", 5, 10),
    ...(users.large && users.large.chat
      ? {
          listeners: {
            executor: "per-vu-iterations",
            exec: "listen",
            vus: Math.min(LISTENERS, users.large.chatMembers.length),
            iterations: 1,
            maxDuration: `${seconds(DURATION) + 30}s`,
            env: { LISTEN_SECONDS: String(seconds(DURATION)) },
          },
        }
      : {}),
    // A match report is shared (P3.11): 500 visitors a minute on one post.
    shared: rate("sharedReport", 500, 10, { timeUnit: "1m" }),
    // Sign-up rush: one minute in, everyone tries for the few places.
    signup: rate("signUp", 15, 30, { startTime: "30s", duration: "30s" }),
    // The treasurer: the big register, exports and reports.
    treasurer: rate("treasurer", 1, 4, { timeUnit: "2s" }),
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    ...Object.fromEntries(
      Object.entries(ROUTES).map(([route, budget]) => [
        `http_req_duration{name:${route}}`,
        [`p(95)<${Math.round(BUDGETS[budget] * FACTOR)}`],
      ]),
    ),
  },
  summaryTrendStats: ["p(50)", "p(95)", "p(99)", "max", "count"],
  setupTimeout: "5m",
  teardownTimeout: "1m",
};

export function setup() {
  return { rush: prepareRush(), accounting: prepareAccounting(), report: prepareReport() };
}

export function teardown(data) {
  checkRush(data);
}

const ms = (v) => (v === undefined ? "–" : v.toFixed(1));

/** A Markdown table per route (the CI job summary) and the raw numbers. */
export function handleSummary(data) {
  const rows = Object.entries(ROUTES).map(([route, budget]) => {
    const metric = data.metrics[`http_req_duration{name:${route}}`];
    const v = metric ? metric.values : {};
    const limit = Math.round(BUDGETS[budget] * FACTOR);
    const ok =
      metric && metric.thresholds ? Object.values(metric.thresholds).every((t) => t.ok) : true;
    return `| \`${route}\` | ${v.count ?? 0} | ${ms(v["p(50)"])} | ${ms(v["p(95)"])} | ${ms(v["p(99)"])} | ${limit} | ${ok ? "✅" : "❌"} |`;
  });
  const failed = data.metrics.http_req_failed ? data.metrics.http_req_failed.values.rate : 0;
  const checks = data.metrics.checks ? data.metrics.checks.values : { passes: 0, fails: 0 };
  const heard = data.metrics.realtime_messages_heard
    ? data.metrics.realtime_messages_heard.values.count
    : 0;
  const reqs = data.metrics.http_reqs ? data.metrics.http_reqs.values : { count: 0, rate: 0 };
  const md = [
    `## Load test (rate ×${RATE}, budgets ×${FACTOR})`,
    "",
    `${reqs.count} requests (${reqs.rate.toFixed(1)}/s), failed ${(failed * 100).toFixed(2)} %, checks ${checks.passes} passed and ${checks.fails} failed, ${heard} chat messages heard on WebSockets.`,
    "",
    "| Route | Requests | p50 ms | p95 ms | p99 ms | Budget p95 | |",
    "|---|---:|---:|---:|---:|---:|---|",
    ...rows,
    "",
  ].join("\n");
  return {
    stdout: `${md}\n`,
    [`${__ENV.OUT_DIR || "./.data"}/summary.md`]: md,
    [`${__ENV.OUT_DIR || "./.data"}/summary.json`]: JSON.stringify(data, null, 2),
  };
}
