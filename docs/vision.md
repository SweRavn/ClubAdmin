# Vision

Why Laganda exists and what it stands for: the [manifesto](../MANIFESTO.md)
("the Wikipedia of non-profit clubs", decided 2026-12-24). This document turns
it into goals and principles.

## Problem

Swedish and other European sports clubs run on volunteers. The tools they use
(SportAdmin, MyClub, laget.se) are proprietary, often slow, and lock the club's
data in. If a service shuts down, clubs lose their history and must migrate under
pressure.

## Goal

A fast, secure, open-source club management system that:

- a volunteer can learn without training,
- loads quickly on a cheap phone over mobile data,
- keeps the club in control of its data (export everything, self-host if needed),
- handles the legal and safety obligations of working with children
  (GDPR, background checks, safe communication),
- adapts to each country's rules (language, time zone, grants, background checks)
  through country packs.

## Users

| User | Typical needs |
|---|---|
| Member / player | See schedule, respond to activities, chat with team, pay fees |
| Parent / guardian | Act on behalf of children, sign up, drive car pool, get messages |
| Relative / supporter | Follow a child or team, watch streams (read-only) |
| Leader / coach | Plan trainings, take attendance, message team, share plans |
| Team manager | Team cash desk, events, logistics |
| Board member / club manager | Members, roles, documents, meetings, budget, reporting, background checks |
| Club staff | Time reporting, salary data |
| Platform operator | Runs the hosted service, billing, support (no default access to club data) |

## Principles

1. **Speed is a feature.** Responsiveness for the person using it comes
   first, and is designed for, measured and kept (see `performance.md`).
2. **The app first, the cache first.** Most people use Laganda through the
   mobile app, so the app is where responsiveness matters most. The app keeps
   as much as it can on the phone and shows it at once: everything it has
   shown, and what the person will most likely open next (the coming week),
   fetched in the background. The network refreshes what is shown; it never
   stands between a tap and the screen. Writes that can wait (answers,
   attendance) are saved on the phone and sent when there is coverage.
3. **Privacy and safety by design.** Least data, least access, everything audited.
4. **One person, many contexts.** A person has one account and many memberships.
   **Aggregate across them, few clicks:** wherever a person has the same
   kind of thing in several groups or clubs (activities, answers to give,
   chat channels, announcements, car pools, documents, duty shifts), the app
   gives one "Mina …" list across them, so nobody clicks through every group.
5. **Country-agnostic core, country packs and plugins at the edge.**
6. **Open data.** Full export in documented formats. No lock-in.
7. **Boring, maintainable technology.** One language, one database, few moving parts.
8. **Openness is favoured, never forced.** Laganda makes it easy to show the
   members what the club decided and where its money goes, and recommends it;
   how a club is run is the club's own choice (except what protects people and
   what the law requires). Openness is about the club's affairs, never about
   people's data: where the two collide, principle 3 wins.
9. **Cheap to run, and open about the cost.** Every feature is weighed against
   what it costs to run, and those who share the cost can see how it is made
   up.

## Non-goals (for now)

- Full bookkeeping and payroll engines. We integrate with existing systems.
- Building our own video infrastructure. We integrate with providers.
- Federation-level competition management (fixtures, referees, tables).
