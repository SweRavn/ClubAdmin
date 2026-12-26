// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { AutomationsModule, AutomationsService } from "../automations/index.ts";
import { BackupsModule, BackupsService } from "../backups/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { SessionsService } from "../identity/index.ts";
import { InvitationsService, JoiningModule } from "../joining/index.ts";
import { NotificationsModule, NotificationsService } from "../notifications/index.ts";
import { OnboardingModule, OnboardingService } from "../onboarding/index.ts";
import { RolesModule, RolesService } from "../roles/index.ts";
import { SharedContentService, TrainingLibraryModule } from "../training-library/index.ts";
import { OpsConsoleController } from "./ops-console.controller.ts";
import { OpsConsoleService } from "./ops-console.service.ts";

@Module({
  imports: [
    AccountsModule,
    AuthorizationModule,
    AutomationsModule,
    BackupsModule,
    ClubsModule,
    JoiningModule,
    NotificationsModule,
    OnboardingModule,
    RolesModule,
    TrainingLibraryModule,
  ],
  controllers: [OpsConsoleController],
  providers: [
    {
      provide: OpsConsoleService,
      inject: [
        DATABASE,
        API_CONFIG,
        AccountsService,
        AutomationsService,
        BackupsService,
        ClubsService,
        InvitationsService,
        NotificationsService,
        OnboardingService,
        RolesService,
        SessionsService,
        SharedContentService,
      ],
      useFactory: (
        db: OptionalDatabase,
        config: ApiConfig,
        accounts: AccountsService,
        automations: AutomationsService,
        backups: BackupsService,
        clubs: ClubsService,
        invitations: InvitationsService,
        notifications: NotificationsService,
        onboarding: OnboardingService,
        roles: RolesService,
        sessions: SessionsService,
        sharedContent: SharedContentService,
      ) =>
        new OpsConsoleService(requireDatabase(db), {
          accounts,
          automations,
          backups,
          clubs,
          invitations,
          notifications,
          onboarding,
          roles,
          sessions,
          sharedContent,
          version: config.APP_VERSION,
          billingEnabled: config.BILLING_ENABLED,
        }),
    },
  ],
})
export class OpsConsoleModule {}
