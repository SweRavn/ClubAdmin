// SPDX-License-Identifier: AGPL-3.0-only
import { createDatabase } from "@laganda/db";
import { createLogger, loadEnvFiles, onShutdown } from "@laganda/server-kit";

import { createApp } from "./app.ts";
import { loadApiConfig } from "./config.ts";
import { ActivitiesService } from "./modules/activities/index.ts";
import { AuthorizationService, PersonPresenter } from "./modules/authorization/index.ts";
import {
  appletsDir,
  AutomationsRunner,
  AutomationsTriggers,
  loadOfficialApplets,
  readOfficialApplets,
} from "./modules/automations/index.ts";
import { BackgroundChecksService } from "./modules/background-checks/index.ts";
import { BookingsService } from "./modules/bookings/index.ts";
import { CashDesksService } from "./modules/cash-desks/index.ts";
import { DietaryService } from "./modules/dietary/index.ts";
import { EventsService } from "./modules/events/index.ts";
import { PayoutsService } from "./modules/expenses/index.ts";
import { FeeRunsService } from "./modules/fees/index.ts";
import { GrantsService } from "./modules/grants/index.ts";
import { GuardianshipsService } from "./modules/guardianships/index.ts";
import { SessionsService, zitadelUsers } from "./modules/identity/index.ts";
import { MemberImportsService } from "./modules/members/index.ts";
import { PaymentsService } from "./modules/payments/index.ts";
import { PeopleService } from "./modules/people/index.ts";
import { PluginsService } from "./modules/plugins/index.ts";
import {
  LeavingService,
  OUTSTANDING_OBLIGATIONS,
  type OutstandingObligationsProvider,
  PrivacyCasesService,
} from "./modules/privacy/index.ts";
import { SupportService } from "./modules/support/index.ts";
import { loadWatchCatalogue, packCatalogue, WatchesFetcher } from "./modules/watches/index.ts";
import { DATABASE, requireDatabase } from "./platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "./platform/infra/object-storage.ts";
import { startApiJobs } from "./platform/jobs/api-jobs.ts";

loadEnvFiles();
const config = loadApiConfig();
const logger = createLogger({ service: "laganda-api", level: config.LOG_LEVEL });

const app = await createApp(config, { logger });
await app.listen({ host: config.API_HOST, port: config.API_PORT });
logger.info(
  { host: config.API_HOST, port: config.API_PORT, nodeEnv: config.NODE_ENV },
  "api listening",
);

// Jobs that use the domain services run here (ADR 0033): member imports
// (P1.3b), expiring event offers (P1.6), "download my data" and erasure
// (P1.8b; the erasure runs privacy.erase_person as laganda_retention).
const retentionDb =
  config.MEMBER_IMPORT_JOBS && config.DATABASE_RETENTION_URL
    ? createDatabase({ url: config.DATABASE_RETENTION_URL, max: 1 })
    : null;
// The official applets (P3.18): the repository's applets/ into the catalogue.
const officialApplets = appletsDir();
if (officialApplets && app.get(DATABASE)) {
  const added = await loadOfficialApplets(
    requireDatabase(app.get(DATABASE)),
    readOfficialApplets(officialApplets),
  );
  if (added > 0) logger.info({ added }, "official applet versions loaded");
}

// The watch catalogue (P3.19): the country packs' sources whose plugin is installed.
if (app.get(DATABASE)) {
  const changed = await loadWatchCatalogue(
    requireDatabase(app.get(DATABASE)),
    packCatalogue(),
    app.get(PluginsService).newsSources(),
  );
  if (changed > 0) logger.info({ changed }, "watch catalogue loaded");
}

const importJobs =
  config.MEMBER_IMPORT_JOBS && config.DATABASE_URL
    ? await startApiJobs({
        databaseUrl: config.DATABASE_URL,
        concurrency: config.MEMBER_IMPORT_CONCURRENCY,
        imports: app.get(MemberImportsService),
        events: app.get(EventsService),
        activities: app.get(ActivitiesService),
        bookings: app.get(BookingsService),
        grants: app.get(GrantsService),
        checks: app.get(BackgroundChecksService),
        payments: app.get(PaymentsService),
        cashDesks: app.get(CashDesksService),
        payouts: app.get(PayoutsService),
        feeRuns: app.get(FeeRunsService),
        automations: app.get(AutomationsRunner),
        automationTriggers: app.get(AutomationsTriggers),
        watches: app.get(WatchesFetcher),
        ...privacyJobDeps(),
        logger,
      })
    : null;

function privacyJobDeps() {
  const db = requireDatabase(app.get(DATABASE));
  const storage = app.get<OptionalObjectStorage>(OBJECT_STORAGE);
  const zitadelUrl = config.ZITADEL_API_URL ?? config.AUTH_ISSUER;
  return {
    exports: {
      db,
      retentionDb,
      storage,
      people: app.get(PeopleService),
      events: app.get(EventsService),
      dietary: app.get(DietaryService),
      privacyCases: app.get(PrivacyCasesService),
      payouts: app.get(PayoutsService),
      support: app.get(SupportService),
      presenter: app.get(PersonPresenter),
      authorization: app.get(AuthorizationService),
    },
    erasure: {
      db,
      retentionDb,
      storage,
      leaving: app.get(LeavingService),
      guardianships: app.get(GuardianshipsService),
      obligations: app.get<OutstandingObligationsProvider[]>(OUTSTANDING_OBLIGATIONS),
      sessions: app.get(SessionsService),
      logger,
      zitadelUsers:
        zitadelUrl && config.ZITADEL_API_TOKEN
          ? zitadelUsers(zitadelUrl, config.ZITADEL_API_TOKEN)
          : undefined,
    },
  };
}

onShutdown(logger, async () => {
  await importJobs?.stop();
  await retentionDb?.close();
  await app.close();
});
