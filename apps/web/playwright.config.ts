// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end tests against the running stack (pnpm dev:services, the API and
// the web app): real login through Zitadel and DEV_AUTH. Run with
// `pnpm --filter @laganda/web test:e2e`; BASE_URL defaults to the local site.

import { defineConfig, devices } from "@playwright/test";

const chromium = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "e2e",
  // `next dev` builds a page when it is first opened: 9.9 s for one of them on
  // a slow CI runner. How fast the product is, is measured on the production
  // build (Lighthouse).
  timeout: process.env.E2E_PRODUCTION ? 60_000 : 90_000,
  expect: { timeout: process.env.E2E_PRODUCTION ? 10_000 : 25_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.BASE_URL ?? "https://laganda.localhost",
    // Caddy's local development CA.
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    ...(chromium ? { launchOptions: { executablePath: chromium } } : {}),
  },
  // E2E_PRODUCTION=1: only the checks against the production build (`next
  // build && next start`, no DEV_AUTH); otherwise the suite against `next dev`.
  projects: process.env.E2E_PRODUCTION
    ? [{ name: "production", testMatch: /production\.spec\.ts/ }]
    : [
        // Signs up through Zitadel first.
        { name: "zitadel", testMatch: /zitadel\.spec\.ts/ },
        // Skipped unless the API asks a local stand-in for the range API.
        {
          name: "password-breach",
          testMatch: /password-breach\.spec\.ts/,
          dependencies: ["zitadel"],
        },
        {
          name: "dev-auth",
          testMatch: /(dev-auth|app-shell)\.spec\.ts/,
          dependencies: ["zitadel"],
        },
        // The public help and the "?" (P3.14): reads only.
        { name: "help", testMatch: /help\.spec\.ts/, dependencies: ["dev-auth"] },
        // The search in the top bar: reads only.
        {
          name: "function-search",
          testMatch: /function-search\.spec\.ts/,
          dependencies: ["dev-auth"],
        },
        // The frame on a phone (P3.33 part B): reads only.
        {
          name: "phone-menu",
          testMatch: /phone-menu\.spec\.ts/,
          dependencies: ["function-search"],
        },
        // Reads the seeded inboxes before other specs create notices (P1.7).
        {
          name: "notifications",
          testMatch: /notifications\.spec\.ts/,
          dependencies: ["help"],
        },
        // Changes the demo data: after the specs that read it.
        { name: "joining", testMatch: /joining\.spec\.ts/, dependencies: ["notifications"] },
        { name: "members", testMatch: /members\.spec\.ts/, dependencies: ["joining"] },
        { name: "families", testMatch: /families\.spec\.ts/, dependencies: ["members"] },
        {
          name: "member-imports",
          testMatch: /member-imports\.spec\.ts/,
          dependencies: ["families"],
        },
        {
          name: "activities",
          testMatch: /activities\.spec\.ts/,
          dependencies: ["member-imports"],
        },
        { name: "events", testMatch: /events\.spec\.ts/, dependencies: ["activities"] },
        // Club-defined roles (P1.15 A2): changes SVK's own role.
        { name: "roles", testMatch: /roles\.spec\.ts/, dependencies: ["events"] },
        // At least two administrators (P1.15 A3): suspends SVK's third administrator.
        {
          name: "administrators",
          testMatch: /administrators\.spec\.ts/,
          dependencies: ["roles"],
        },
        // The file archive (P2.2): uploads a file to IK Norrbacka's F2015.
        {
          name: "documents",
          testMatch: /documents\.spec\.ts/,
          dependencies: ["administrators"],
        },
        // Announcements (P2.3): Göran writes one to IK Norrbacka's board.
        {
          name: "announcements",
          testMatch: /announcements\.spec\.ts/,
          dependencies: ["documents"],
        },
        // Governing documents and meetings (P2.4): IK Norrbacka's statutes and board.
        {
          name: "governing",
          testMatch: /governing\.spec\.ts/,
          dependencies: ["announcements"],
        },
        // Car pools and mileage claims (P2.5): IK Norrbacka P2012's away match.
        {
          name: "carpools",
          testMatch: /carpools\.spec\.ts/,
          dependencies: ["governing"],
        },
        // Volunteer duties (P2.6): IK Norrbacka P2012's home match.
        {
          name: "duties",
          testMatch: /duties\.spec\.ts/,
          dependencies: ["carpools"],
        },
        { name: "grants", testMatch: /grants\.spec\.ts/, dependencies: ["duties"] },
        // Background checks (P2.8): SVK's registrar, IKN P2012's leaders.
        {
          name: "background-checks",
          testMatch: /background-checks\.spec\.ts/,
          dependencies: ["grants"],
        },
        // Programmes (P2.9): lays out SVK's "Höstcupen" and IKN's "Städdag".
        {
          name: "programmes",
          testMatch: /programmes\.spec\.ts/,
          dependencies: ["background-checks"],
        },
        // Call-ups across groups (P2.10): calls up one more guest to SVK F2017's match.
        { name: "call-ups", testMatch: /call-ups\.spec\.ts/, dependencies: ["programmes"] },
        // Clothing sizes and jersey numbers (P2.11): confirms Alva's sizes, numbers Elsa.
        { name: "sizes", testMatch: /sizes\.spec\.ts/, dependencies: ["call-ups"] },
        // Dietary needs (P3.4): records Elsa's allergy, reads F2017's counts.
        { name: "dietary", testMatch: /dietary\.spec\.ts/, dependencies: ["sizes"] },
        // Bookkeeping (P3.5): a voucher with a receipt, reports, SIE, SVK's
        // reopening signed by Mikael, FIL's year closed and adopted.
        { name: "accounting", testMatch: /accounting\.spec\.ts/, dependencies: ["dietary"] },
        // Payments (P3.6): Erik pays Maja's cup fee, Sara refunds part of it (booked).
        { name: "payments", testMatch: /payments\.spec\.ts/, dependencies: ["accounting"] },
        // Member fees (P3.7): Anna pays Elsa's training fee; Sara adds a fee, sends its
        // invoices and the reminders due, registers a payment, credits; Erik's paid view.
        { name: "fees", testMatch: /fees\.spec\.ts/, dependencies: ["payments"] },
        // The chat (P2.1, P2.7b): SVK F2017's channel.
        // Automations (P3.18): SVK's welcome letter, a new member, an own applet reviewed.
        { name: "automations", testMatch: /automations\.spec\.ts/, dependencies: ["fees"] },
        // Watches (P3.19): Anna forwards SVK's federation news to Herr senior as a draft,
        // Sara adds a feed, the operator's sources.
        { name: "watches", testMatch: /watches\.spec\.ts/, dependencies: ["automations"] },
        // Challenges (S.1): the operator lists this machine's networks and removes them;
        // no other spec may run meanwhile.
        { name: "challenges", testMatch: /challenges\.spec\.ts/, dependencies: ["watches"] },
        // Team cash desks (P3.8): Sara creates Herr senior's desk, reconciles it and
        // moves money to it; records F2017's cost with a receipt and asks for a
        // contribution, which Anna pays.
        { name: "cash-desks", testMatch: /cash-desks\.spec\.ts/, dependencies: ["challenges"] },
        { name: "chat", testMatch: /chat\.spec\.ts/, dependencies: ["cash-desks"] },
        // Sections and collections (P3.20): Anna creates a section and moves a new team
        // into it, a collection by rule; Mats sends an announcement to Volleybollsektionen.
        { name: "sections", testMatch: /sections\.spec\.ts/, dependencies: ["chat"] },
        // Match documentation (P3.22): Göran adds a sport and a formation to IK Norrbacka,
        // Ahmed one for P2012.
        { name: "matches", testMatch: /matches\.spec\.ts/, dependencies: ["sections"] },
        // The forms of a sport and their rules (P3.24), on SVK's teams.
        { name: "match-rules", testMatch: /match-rules\.spec\.ts/, dependencies: ["matches"] },
        // Activity profiles (P3.23): Göran for F2015, and P2012's parts; put back at the end.
        {
          name: "activity-profiles",
          testMatch: /activity-profiles\.spec\.ts/,
          dependencies: ["match-rules"],
        },
        // The choir's repertoire and its concert (P3.23 part B): Britt, put back at the end.
        {
          name: "repertoire",
          testMatch: /repertoire\.spec\.ts/,
          dependencies: ["activity-profiles"],
        },
        // The scout troop's badges (P3.23 part C): Aron and Camilla, put back at the end.
        { name: "badges", testMatch: /badges\.spec\.ts/, dependencies: ["repertoire"] },
        // The clubs' public pages (P3.11): Anna and Erik, put back at the end.
        {
          name: "public-pages",
          testMatch: /public-pages\.spec\.ts/,
          dependencies: ["badges"],
        },
        // Facility booking (P3.15): Erik asks for SVK's hall, Sara answers (Mats
        // was suspended above); Anna rents a court and Maja sees no name.
        // Cancelled again at the end.
        { name: "bookings", testMatch: /bookings\.spec\.ts/, dependencies: ["public-pages"] },
        // The training library (P3.13): Erik writes and archives, Johan copies.
        {
          name: "training-library",
          testMatch: /training-library\.spec\.ts/,
          dependencies: ["bookings"],
        },
        // The text editor (P3.28), on an exercise of Erik's own that he takes away again.
        {
          name: "text-editor",
          testMatch: /text-editor\.spec\.ts/,
          dependencies: ["training-library"],
        },
        // Training plans (P3.13): Erik on F2017's series and one training of it.
        {
          name: "training-plans",
          testMatch: /training-plans\.spec\.ts/,
          dependencies: ["text-editor"],
        },
        // Sharing between clubs (P3.13): Erik shares and takes back, Ahmed in IKN copies.
        {
          name: "training-sharing",
          testMatch: /training-sharing\.spec\.ts/,
          dependencies: ["training-plans"],
        },
        // Budgets (P3.10): Sara fills in SVK's draft and adopts it on the annual meeting's
        // agenda; Mikael follows it up, Erik reads F2017's.
        { name: "budgets", testMatch: /budgets\.spec\.ts/, dependencies: ["training-sharing"] },
        // Claims paid out and shifts bought out (P3.9): Erik's purchase claim approved and
        // paid in Sara's batch, Peter pays Anna by hand, Anna buys out Elsa's second
        // shift, Mikael's credit is used by a run.
        { name: "payouts", testMatch: /payouts\.spec\.ts/, dependencies: ["budgets"] },
        // The operator console (P3.26): the failed job dropped, FIL read only and open again.
        {
          name: "operator-console",
          testMatch: /operator-console\.spec\.ts/,
          dependencies: ["payouts"],
        },
        // Messages to the clubs (P3.26 part C): one security message to FIL, confirmed by Kari.
        {
          name: "platform-messages",
          testMatch: /platform-messages\.spec\.ts/,
          dependencies: ["operator-console"],
        },
        // Support cases (P3.26 part D): Kari's in FIL, answered by Selma and closed.
        {
          name: "support",
          testMatch: /support\.spec\.ts/,
          dependencies: ["platform-messages"],
        },
        { name: "cleanup", testMatch: /cleanup\.spec\.ts/, dependencies: ["support"] },
        { name: "profile", testMatch: /profile\.spec\.ts/, dependencies: ["cleanup"] },
        // The footer, About, the one privacy page and Erik's name; put back at the end.
        { name: "about", testMatch: /about\.spec\.ts/, dependencies: ["profile"] },
        // Saving in place, the copy button and emoji (ADR 0055): tidies up after itself.
        { name: "saving", testMatch: /saving\.spec\.ts/, dependencies: ["about"] },
        // Taps and errors on a phone (P3.33): attendance, answers, writing to the leaders.
        { name: "easier-web", testMatch: /easier-web\.spec\.ts/, dependencies: ["saving"] },
        // Short forms (P3.33 part D): a new activity, a role, "Done" in IKN P2012's attendance.
        {
          name: "short-forms",
          testMatch: /short-forms\.spec\.ts/,
          dependencies: ["easier-web"],
        },
        // Pages and a form without client JavaScript (ADR 0055): Erik changes his phone and back.
        {
          name: "no-javascript",
          testMatch: /no-javascript\.spec\.ts/,
          dependencies: ["short-forms"],
        },
        // New clubs, several administrators and the guide (ADR 0087): clubs of its own.
        {
          name: "club-setup",
          testMatch: /club-setup\.spec\.ts/,
          dependencies: ["no-javascript"],
        },
        // The club's own look (P3.32): Lars changes Fjordvik's, put back at the end.
        { name: "club-look", testMatch: /club-look\.spec\.ts/, dependencies: ["club-setup"] },
        // Group administration, history, pictures, privacy and waiting lists (P1.8-P1.10, P3.3).
        { name: "groups-admin", testMatch: /groups-admin\.spec\.ts/, dependencies: ["club-look"] },
        { name: "history", testMatch: /history\.spec\.ts/, dependencies: ["groups-admin"] },
        { name: "pictures", testMatch: /pictures\.spec\.ts/, dependencies: ["history"] },
        { name: "waitlists", testMatch: /waitlists\.spec\.ts/, dependencies: ["pictures"] },
        { name: "privacy", testMatch: /privacy\.spec\.ts/, dependencies: ["waitlists"] },
        // Questions about personal data (P3.31).
        {
          name: "data-protection",
          testMatch: /data-protection\.spec\.ts/,
          dependencies: ["privacy"],
        },
      ],
});
