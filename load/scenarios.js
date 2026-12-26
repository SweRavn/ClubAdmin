// SPDX-License-Identifier: AGPL-3.0-only
// The load scenarios of P3.16 (decision 8, load/README.md). Each
// exported function is one iteration: one person doing one thing in the app.

import { check, sleep } from "k6";
import { Counter } from "k6/metrics";
import { WebSocket } from "k6/websockets";

import { call, families, pick, setupCall, teams, users, uuid, visit } from "./lib.js";

const range = () => {
  const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const to = new Date(Date.now() + 28 * 86_400_000).toISOString();
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=500`;
};

/**
 * Sunday evening: a parent opens the app (Home's requests), looks at the
 * notifications and answers next week's training for their child.
 */
export function sundayEvening() {
  const f = pick(families);
  const ok = (res) => check(res, { "sunday: 2xx": (r) => r.status >= 200 && r.status < 300 });
  ok(call(f.parent, "GET", "GET /me", "/me"));
  ok(call(f.parent, "GET", "GET /me/schedule", `/me/schedule?${range()}`));
  ok(call(f.parent, "GET", "GET /me/notifications/unread-count", "/me/notifications/unread-count"));
  ok(call(f.parent, "GET", "GET /me/events", "/me/events?limit=50"));
  ok(call(f.parent, "GET", "GET /me/notifications", "/me/notifications"));
  ok(call(f.parent, "GET", "GET /me/chats", "/me/chats"));
  if (f.team.next) {
    const status = Math.random() < 0.8 ? "attending" : "not_attending";
    ok(
      call(
        f.parent,
        "PUT",
        "PUT /activities/{id}/responses/{personId}",
        `/activities/${f.team.next}/responses/${f.child}`,
        { status },
      ),
    );
  }
}

/** Match day, leaders: open the latest session's attendance and record it. */
export function attendance() {
  const team = pick(teams.filter((t) => t.last && t.leaders && t.leaders.length));
  const leader = pick(team.leaders);
  const res = call(
    leader,
    "GET",
    "GET /activities/{id}/attendance",
    `/activities/${team.last}/attendance`,
  );
  if (!check(res, { "attendance: read": (r) => r.status === 200 })) return;
  const body = res.json();
  if (!body.canRecord && !body.canCorrect) return;
  const marks = body.participants.slice(0, 20).map((m) => ({
    personId: m.person.id,
    status: Math.random() < 0.85 ? "present" : "absent",
    role: "participant",
  }));
  if (!marks.length) return;
  check(
    call(leader, "PUT", "PUT /activities/{id}/attendance", `/activities/${team.last}/attendance`, {
      marks,
      ...(body.locked ? { correctedReason: "load" } : {}),
    }),
    { "attendance: recorded": (r) => r.status === 200 },
  );
}

/** Messages the listeners heard (the fan-out reaches every instance). */
export const heard = new Counter("realtime_messages_heard");

/** The busy channel: Storklubben's first team, 250 members. */
const busy = users.large && users.large.chat ? users.large : null;

/** Match day, chat: a member reads the channel and writes in it. */
export function chat() {
  const useBusy = busy && Math.random() < 0.5;
  const club = useBusy ? busy.id : null;
  const team = useBusy ? null : pick(teams.filter((t) => t.chat));
  const clubId = club || team.club;
  const chatId = useBusy ? busy.chat : team.chat;
  const person = useBusy ? pick(busy.chatMembers) : pick(team.families).child;
  const path = `/clubs/${clubId}/chats/${chatId}/messages`;
  check(call(person, "GET", "GET /clubs/{id}/chats/{id}/messages", path), {
    "chat: read": (r) => r.status === 200,
  });
  check(
    call(
      person,
      "POST",
      "POST /clubs/{id}/chats/{id}/messages",
      path,
      { body: "Lasttest" },
      {
        expect: [201],
      },
    ),
    { "chat: sent": (r) => r.status === 201 },
  );
}

/**
 * Match day, listeners: members of the busy channel keep the app open
 * (one WebSocket each) for the length of the run and count the messages
 * they hear. Messages must reach clients on every API instance.
 */
export function listen() {
  if (!busy) return;
  // Apps open over a while, not in one millisecond: spread the connections
  // over the first ten seconds.
  sleep(Math.random() * 10);
  const person = busy.chatMembers[(__VU - 1) % busy.chatMembers.length];
  const res = call(
    person,
    "POST",
    "POST /realtime/tickets",
    "/realtime/tickets",
    {},
    {
      expect: [200, 201],
    },
  );
  if (!check(res, { "realtime: ticket": (r) => r.status === 200 || r.status === 201 })) return;
  const url = res.json("url").replace(/^http/, "ws");
  const seconds = Number(__ENV.LISTEN_SECONDS || "60");
  const ws = new WebSocket(url);
  let ready = false;
  ws.onmessage = (e) => {
    const event = JSON.parse(e.data);
    if (event.type === "ready") ready = true;
    if (event.type === "message.created") heard.add(1);
  };
  ws.onopen = () => {
    const ping = setInterval(() => ws.send(JSON.stringify({ type: "ping" })), 20_000);
    setTimeout(() => {
      clearInterval(ping);
      check(null, { "realtime: ready": () => ready });
      ws.close();
    }, seconds * 1000);
  };
  ws.onerror = () => check(null, { "realtime: no error": () => false });
}

/**
 * Sign-up rush: the rush events (made in setup: few places, a fee, a
 * waiting list with offers) open to the whole club at once; parents sign
 * their children up, and those who got a place pay with the fake provider.
 */
export function signUp(data) {
  const club = pick(data.rush);
  const f = pick(club.families);
  const res = call(
    f.parent,
    "PUT",
    "PUT /events/{id}/registrations/{personId}",
    `/events/${club.event}/registrations/${f.child}`,
    { answers: {} },
    { expect: [200, 409, 422] },
  );
  check(res, { "sign-up: answered": (r) => [200, 409, 422].includes(r.status) });
  call(f.parent, "GET", "GET /events/{id}", `/events/${club.event}`);
  if (res.status !== 200) return;
  const payments = call(f.parent, "GET", "GET /me/payments", "/me/payments?limit=20");
  const open = (payments.status === 200 ? payments.json("items") : []).find(
    (p) => p.eventId === club.event && p.status === "open",
  );
  if (!open) return;
  check(
    call(
      f.parent,
      "POST",
      "POST /clubs/{id}/payment-requests/{id}/payments",
      `/clubs/${club.club}/payment-requests/${open.id}/payments`,
      { method: "fake" },
      { expect: [201, 409] },
    ),
    { "sign-up: payment started": (r) => r.status === 201 || r.status === 409 },
  );
}

/**
 * Treasurer's run: the register of the large club page by page, its
 * facets, a cup's registrations as CSV and the accounting reports and SIE
 * export of the large club (accounting switched on in setup).
 */
export function treasurer(data) {
  const large = users.large;
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const res = call(
      large.manager,
      "GET",
      "GET /clubs/{id}/members",
      `/clubs/${large.id}/members?limit=50${cursor ? `&cursor=${cursor}` : ""}`,
    );
    if (!check(res, { "treasurer: register": (r) => r.status === 200 })) break;
    cursor = res.json("nextCursor");
    if (!cursor) break;
  }
  call(large.manager, "GET", "GET /clubs/{id}/members/facets", `/clubs/${large.id}/members/facets`);
  const club = pick(users.clubs.filter((c) => c.cup));
  call(
    club.manager,
    "GET",
    "GET /events/{id}/registrations.csv",
    `/events/${club.cup}/registrations.csv`,
  );
  if (data.accounting) {
    const treasurer = large.treasurer;
    const q = `fiscalYearId=${data.accounting.year}`;
    for (const report of ["trial-balance", "income-statement"]) {
      check(
        call(
          treasurer,
          "GET",
          `GET /clubs/{id}/accounting/reports/${report}`,
          `/clubs/${large.id}/accounting/reports/${report}?${q}`,
          undefined,
          { mfa: true },
        ),
        { "treasurer: report": (r) => r.status === 200 },
      );
    }
    check(
      call(
        treasurer,
        "GET",
        "GET /clubs/{id}/accounting/fiscal-years/{id}/sie",
        `/clubs/${large.id}/accounting/fiscal-years/${data.accounting.year}/sie`,
        undefined,
        { mfa: true },
      ),
      { "treasurer: SIE": (r) => r.status === 200 },
    );
  }
  sleep(1);
}

// --- setup ----------------------------------------------------------------------

/**
 * One rush event per load club (the first eight clubs): a club event with
 * ten places at 150 kronor and a waiting list with offers, open now, made
 * by the club's manager. Its families: every
 * family of the club.
 */
export function prepareRush() {
  const now = Date.now();
  const at = (ms) => new Date(now + ms).toISOString();
  const day = 86_400_000;
  return users.clubs.slice(0, 8).flatMap((club) => {
    const res = setupCall(club.manager, "POST", `/clubs/${club.id}/events`, {
      title: "Lastcup",
      audience: "club",
      startsAt: at(20 * day),
      endsAt: at(20 * day + 6 * 3_600_000),
      registrationClosesAt: at(10 * day),
      capacity: 10,
      waitlistMode: "offer",
      priceMinor: 15_000,
      publish: true,
    });
    if (res.status !== 201) {
      console.warn(`rush event for ${club.id}: HTTP ${res.status} ${res.body}`);
      return [];
    }
    const clubFamilies = families.filter((f) => f.team.club === club.id);
    return [{ club: club.id, event: res.json("id"), families: clubFamilies, capacity: 10 }];
  });
}

/** After the run: no rush event holds more confirmed places than it has. */
export function checkRush(data) {
  for (const r of data.rush) {
    const club = users.clubs.find((c) => c.id === r.club);
    const res = setupCall(club.manager, "GET", `/events/${r.event}/registrations?limit=100`);
    if (res.status !== 200) continue;
    const confirmed = res.json("items").filter((x) => x.status === "confirmed").length;
    check(null, { "sign-up: never overbooked": () => confirmed <= r.capacity });
  }
}

/**
 * A post on a club's public page (P3.11), written by its manager and
 * published by the worker. Null when the stack has the public pages off
 * (FEATURE_PUBLIC_PAGES): the scenario then does nothing.
 */
export function prepareReport() {
  const club = users.clubs[0];
  const base = `/clubs/${club.id}`;
  const opts = { mfa: true };
  const post = uuid();
  const steps = [
    ["PATCH", `${base}/public-site`, { blocks: [{ key: "news", shown: true }] }],
    ["POST", `${base}/public-site/on`, {}],
    ["PUT", `${base}/public-posts/${post}`, { title: "Lasttest", body: "En tajt match." }],
    ["POST", `/public-posts/${post}/submit`, {}],
  ];
  for (const [method, path, body] of steps) {
    const res = setupCall(club.manager, method, path, body, opts);
    if (res.status >= 300) {
      console.warn(`shared report, ${method} ${path}: HTTP ${res.status}`);
      return null;
    }
  }
  for (let i = 0; i < 60; i++) {
    const res = setupCall(club.manager, "GET", `/public-posts/${post}`, undefined, opts);
    if (res.status === 200 && res.json("status") === "published") {
      return { club: club.slug, post: res.json("path").split("/").pop() };
    }
    sleep(1);
  }
  console.warn("shared report: not published within a minute");
  return null;
}

/** A match report is shared: visitors open the post, and some the club's page after it. */
export function sharedReport(data) {
  if (!data.report) return;
  const base = `/public/clubs/${data.report.club}`;
  check(visit("GET /public/clubs/{slug}/posts/{slug}", `${base}/posts/${data.report.post}`), {
    "shared report: read": (r) => r.status === 200,
  });
  if (Math.random() < 0.2) {
    check(visit("GET /public/clubs/{slug}/site", `${base}/site`), {
      "shared report: the club's page": (r) => r.status === 200,
    });
  }
}

/**
 * Accounting for the large club, by its treasurer: switched on once with
 * the Swedish template, and vouchers posted so the reports have something to add up.
 */
export function prepareAccounting() {
  const large = users.large;
  if (!large || !large.treasurer) return null;
  const base = `/clubs/${large.id}/accounting`;
  const year = new Date().getUTCFullYear();
  const opts = { mfa: true };
  // Switched on once; a second run finds it on (409) and carries on.
  const enabled = setupCall(
    large.treasurer,
    "POST",
    `${base}/enable`,
    {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${year}-01-01`,
        endsOn: `${year}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    },
    opts,
  );
  if (enabled.status >= 300 && enabled.status !== 409) {
    console.warn(`accounting: HTTP ${enabled.status} ${enabled.body}`);
    return null;
  }
  const years = setupCall(large.treasurer, "GET", `${base}/fiscal-years`, undefined, opts);
  if (years.status !== 200 || !years.json("items").length) return null;
  const yearId = years.json("items")[0].id;
  const accounts = setupCall(large.treasurer, "GET", `${base}/accounts?limit=500`, undefined, opts);
  const series = setupCall(
    large.treasurer,
    "GET",
    `${base}/fiscal-years/${yearId}/series`,
    undefined,
    opts,
  );
  if (accounts.status !== 200 || series.status !== 200) return { year: yearId };
  const byNumber = Object.fromEntries(accounts.json("items").map((a) => [a.number, a.id]));
  const seriesA = series.json("items").find((s) => s.code === "A");
  const posted = Number(__ENV.ACCOUNTING_VOUCHERS || "200");
  if (byNumber["1930"] && byNumber["3010"] && seriesA) {
    for (let i = 0; i < posted; i++) {
      const amount = 10_000 + (i % 50) * 500;
      const draft = setupCall(
        large.treasurer,
        "POST",
        `${base}/vouchers`,
        {
          seriesId: seriesA.id,
          date: `${year}-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, "0")}`,
          text: "Medlemsavgifter",
          counterpartName: "Bankgiro",
          lines: [
            { accountId: byNumber["1930"], debitMinor: amount },
            { accountId: byNumber["3010"], creditMinor: amount },
          ],
        },
        opts,
      );
      if (draft.status !== 201) break;
      setupCall(large.treasurer, "POST", `${base}/vouchers/${draft.json("id")}/post`, {}, opts);
    }
  }
  return { year: yearId };
}
