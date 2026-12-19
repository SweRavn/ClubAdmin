# 0071 — Product name: Laganda

**Status:** Accepted (2026-12-19, the maintainer's decision); to be built in
P3.21. Settles the open Phase 3 decision "the product's new name"
(`docs/roadmap.md`). Amends ADR 0028 (the app's identifiers).

**Context.** "ClubAdmin" is already the name of another product, so the
system needs its own name before the apps go to the app stores (roadmap,
Phase 3). The maintainer has chosen **Laganda** and holds `laganda.eu` and
other domains with the name. Some identifiers can change at any time (texts),
others only at great cost (database roles, migrations, package names) and
some never after a release (the apps' bundle IDs in the stores). So the
decision is as much about what is *not* renamed as what is.

**Decision.**

1. **The product is called Laganda** in everything people see: the web,
   the apps, emails, push notifications, calendar feeds, exports, the login
   pages, the public club pages and the documentation. "Laganda" is a
   proper noun and is not translated.
2. **The name lives in one place.** `PRODUCT_NAME` in `packages/shared`
   (default "Laganda") is the only literal. Message catalogues refer to it
   as the ICU argument `{product}`, never as text. Servers read the
   environment variable `PRODUCT_NAME`, which a self-hosted installation
   may set to its own name (a modified version need not carry ours). The
   apps get it at build time (`app.config.ts`).
3. **Domains of the hosted service:**
   - `laganda.eu`: the web and the public club pages;
   - `api.laganda.eu` and `auth.laganda.eu`: the API and the login;
   - `mail.laganda.eu`: the sending domain, with SPF, DKIM and DMARC, so
     the root domain's reputation is kept apart;
   - `updates.laganda.eu`: app updates (P3.17).

   The maintainer's other Laganda domains redirect permanently to
   `laganda.eu`. Self-hosted installations keep using their own domain
   (`install.sh --domain`); nothing in the code assumes ours.
4. **The apps' identifiers change once, before the first store release.**
   - The bundle ID and Android package become `eu.laganda.app`, with
     `.dev` and `.preview` for the variants.
   - The URL schemes become `laganda://`, `laganda-dev://` and
     `laganda-preview://`.
   - The universal and app links move to `laganda.eu`.
   - `APP_ID` and `APP_SCHEME` stay configurable for self-hosted builds
     (`build-for-server.sh`).
   - Development builds with the old ID are uninstalled once.
   - Zitadel registers the new schemes' redirect URIs. The old ones are
     removed, since no store build ever used them.
5. **Internal identifiers stay `clubadmin`:**
   - the package scope `@clubadmin/*`;
   - the database name, roles and schemas;
   - the environment variable names;
   - the Docker images and compose project;
   - the development hostnames `*.clubadmin.localhost`;
   - the Zitadel configuration files;
   - the telemetry names (`clubadmin.http.server.duration`).

   They are not seen by users. Renaming them would mean new migrations of
   roles and grants, broken installations and broken dashboards for no
   gain. New code keeps using them, so the code base does not end up with
   two names.
6. **Accepted ADRs and finished prompts keep their text** (they record what
   was decided then). Living documents use the new name: the README, the
   docs under `docs/` other than ADRs and prompts, the operations guides
   and `infra/` READMEs.
7. **The repository** may be renamed `SweRavn/laganda` by the maintainer in
   GitHub's settings. GitHub redirects the old URLs, and the links in the
   docs are updated in a later commit. It is not part of P3.21.
8. **Trademark.** Registering the name (PRV, EUIPO) is the maintainer's
   task, outside the code.

**Consequences.**

- The rename is mostly texts: the message catalogues (sv, en, nb), the email
  templates, Zitadel's login texts and the web and app metadata. The i18n
  completeness check covers the new `{product}` argument.
- The apps can be published once P3.21 is done. Their IDs will never change
  again.
- A self-hosted installation can show its own name, which also keeps
  "Laganda" for the hosted service and versions we ship.
- Contributors see "Laganda" in the product and `clubadmin` in the code;
  `CLAUDE.md` and `docs/architecture.md` explain why.
