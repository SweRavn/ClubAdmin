// SPDX-License-Identifier: AGPL-3.0-only
// Pages without a help topic (P3.14). Every entry needs a reason. A page is
// written as its directory under src/app, without route groups; "/*" at the
// end covers that page and everything below.

export const HELP_EXCLUSIONS: Record<string, string> = {
  "/help/*": "the help itself",
  "/training/*": "read without an account: the page says itself what it is",
  "/training": "read without an account: the page says itself what it is",
  "/c/*": "a club's public pages (P3.11): for visitors, the same for everyone",
  // The console's older pages; its newer ones have their help (P3.26).
  "/ops/billing/*": "for operators, whose documentation is docs/operations",
  "/ops/club-types/*": "for operators, whose documentation is docs/operations",
  "/ops/plugins": "for operators, whose documentation is docs/operations",
  "/ops/applet-reviews/*": "for operators, whose documentation is docs/operations",
  "/ops/shared-content-reports/*": "for operators, whose documentation is docs/operations",
  "/ops/watch-sources": "for operators, whose documentation is docs/operations",
  "/ops/suspicious-networks": "for operators, whose documentation is docs/operations",
  "/me/fees": "only leads on to /me/payments",
  "/schedule": "only leads on to the start page",
  "/login": "public: shown before anyone is logged in, and says itself what to do",
  "/me": "only leads on to /me/profile",
  "/me/protection": "only leads to its section on /me/privacy",
  "/about/*": "public: is an explanation itself",
  "/privacy": "public: is an explanation itself",
  "/unavailable": "an error page that says what to do",
  "/[...unknown]": "an address that is no page: the 404",
  "/unsubscribe": "public: opened from an email, one button",
  "/answer/[token]": "public: opened from a calendar, one question",
  "/join": "public: one field, for people who have no account yet",
  "/join/[token]": "public: opened from an invitation, for people who have no account yet",
  "/guardian-invitations/[token]":
    "public: opened from an invitation, for people who have no account yet",
};
