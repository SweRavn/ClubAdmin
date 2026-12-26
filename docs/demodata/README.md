# Demo data

The content of the `demo` seed scenario (ADR 0026), loaded by
`apps/api/src/seed/` with `pnpm db:seed` / `pnpm db:reset`.
[`docs/seed-data.md`](../seed-data.md) describes the same people and clubs in
prose and tables; change both together.

| File | Contains |
|---|---|
| `personas.json` | The named people: fixed ID, name, age (birth dates are computed from it), login (`account`, `none` for children, `invited`), email (`.test` only), locale, phone, address, protected identity, who added a child, and the description and tags shown in the `DEV_AUTH` persona picker |
| `clubs.json` | Clubs (founder, founding time, the persona who acts for the club by default) and groups (hierarchy, owners, admission, how many generated members) |
| `relationships.json` | Guardianships, club memberships, roles, group functions, manager hand-overs, own logins, employments, consents, shared fields, join requests, club invitations, platform operators and support grants |
| `waitlists.json` | Waiting-list entries (named or generated applicants, status, queue time, offers) |
| `history.json` | Changes replayed with their past time so the History panel has content |
| `feeds/` | The demo's watched news (P3.19): RSS files in the style of Svenska Volleybollförbundet, Riksidrottsförbundet and Norges idrettsforbund (made-up news; the seed stores their items, the newest two days old), a district's feed no club follows, and the page every item link opens. Caddy serves them in development at `https://feeds.laganda.localhost/` |
| `receipts/` | Receipts for the demo's bookkeeping of team cash desks (P3.8): `cup-fee.jpg`, a made-up cup fee receipt drawn for the demo (no real shop or person, no metadata), and `balls.jpg`, a made-up receipt for three volleyballs (P3.9); the first is also used by the cash desk end-to-end tests and, as `apps/mobile/maestro/media/receipt.jpg`, the Maestro flow |
| `pictures/` | Profile pictures of a few adult personas (`<persona>-<px>.webp`, 64, 192 and 512 px, as the worker makes them) and drawings for the posts of the public pages (`post-<drawing>-<px>.webp`, 480, 960 and 1600 px, P3.11) and SVK's logo (`logo-strandviken-<px>.webp`, 128 and 512 px, P3.32): abstract compositions made for the demo, no people in them, under the repository's licence (P3.3) |

People, clubs and groups are referred to by key (`anna`, `svk`,
`svk-f2017`). Times are relative to the day of seeding: `now`, `-6y`,
`-14mo`, `-10d`, `+3d`. The files are validated with the Zod schemas in
`packages/shared/src/demodata.ts` when loaded, and every reference is checked;
`pnpm test` loads them.
