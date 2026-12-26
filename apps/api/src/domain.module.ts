// SPDX-License-Identifier: AGPL-3.0-only
// The core domain modules (P0.5) and their read endpoints (P0.7).
import { Module } from "@nestjs/common";

import { AccountingModule } from "./modules/accounting/index.ts";
import { AccountsModule } from "./modules/accounts/index.ts";
import { ActivitiesModule } from "./modules/activities/index.ts";
import { ActivityProfilesModule } from "./modules/activity-profiles/index.ts";
import { AdministratorsModule } from "./modules/administrators/index.ts";
import { AnnouncementsModule } from "./modules/announcements/index.ts";
import { AntiAbuseModule } from "./modules/anti-abuse/index.ts";
import { AuditModule } from "./modules/audit/index.ts";
import { AutomationsModule } from "./modules/automations/index.ts";
import { BackgroundChecksModule } from "./modules/background-checks/index.ts";
import { BackupsModule } from "./modules/backups/index.ts";
import { BadgesModule } from "./modules/badges/index.ts";
import { BookingsModule } from "./modules/bookings/index.ts";
import { BudgetsModule } from "./modules/budgets/index.ts";
import { CalendarModule } from "./modules/calendar/index.ts";
import { CarpoolsModule } from "./modules/carpools/index.ts";
import { CashDesksModule } from "./modules/cash-desks/index.ts";
import { ChatModule } from "./modules/chat/index.ts";
import { ClubLooksModule } from "./modules/club-looks/index.ts";
import { ClubProfilesModule } from "./modules/club-profiles/index.ts";
import { ClubSetupModule } from "./modules/club-setup/index.ts";
import { ClubTypesModule } from "./modules/club-types/index.ts";
// Not in the clubs module's index: it depends on the roles module, which depends on clubs.
import { ClubsApiModule } from "./modules/clubs/clubs-api.module.ts";
import { ClubsModule } from "./modules/clubs/index.ts";
import { DietaryModule } from "./modules/dietary/index.ts";
import { DocumentsModule } from "./modules/documents/index.ts";
import { DutiesModule } from "./modules/duties/index.ts";
import { DutyBuyoutsModule } from "./modules/duty-buyouts/index.ts";
import { EventsModule } from "./modules/events/index.ts";
import { ExpensesModule } from "./modules/expenses/index.ts";
import { FamiliesModule } from "./modules/families/index.ts";
import { FeesModule } from "./modules/fees/index.ts";
import { GrantsModule } from "./modules/grants/index.ts";
import { GroupsModule } from "./modules/groups/index.ts";
import { GuardianshipsModule } from "./modules/guardianships/index.ts";
import { HostingModule } from "./modules/hosting/index.ts";
import { JoiningModule } from "./modules/joining/index.ts";
import { LoginEventsModule } from "./modules/login-events/index.ts";
import { MatchesModule } from "./modules/matches/index.ts";
import { MeetingsModule } from "./modules/meetings/index.ts";
import { MembersModule } from "./modules/members/index.ts";
import { MembershipsModule } from "./modules/memberships/index.ts";
import { NotificationsModule } from "./modules/notifications/index.ts";
import { OnboardingModule } from "./modules/onboarding/index.ts";
import { OpsConsoleModule } from "./modules/ops-console/index.ts";
import { PasswordCheckModule } from "./modules/password-check/index.ts";
import { PaymentsModule } from "./modules/payments/index.ts";
import { PeopleModule } from "./modules/people/index.ts";
import { PersonMergeModule } from "./modules/person-merge/index.ts";
import { PersonPicturesModule } from "./modules/person-pictures/index.ts";
import { PersonProfilesModule } from "./modules/person-profiles/index.ts";
import { PlatformMessagesModule } from "./modules/platform-messages/index.ts";
import { PluginsModule } from "./modules/plugins/index.ts";
import { PrivacyModule } from "./modules/privacy/index.ts";
import { ProgrammesModule } from "./modules/programmes/index.ts";
import { ProtectionModule } from "./modules/protection/index.ts";
import { PublicPagesModule } from "./modules/public-pages/index.ts";
import { RepertoireModule } from "./modules/repertoire/index.ts";
import { ClubRolesModule, RolesModule } from "./modules/roles/index.ts";
import { SizesModule } from "./modules/sizes/index.ts";
import { SupportModule } from "./modules/support/index.ts";
import { TestServerModule } from "./modules/test-server/index.ts";
import { TrainingLibraryModule } from "./modules/training-library/index.ts";
import { WatchesModule } from "./modules/watches/index.ts";

const MODULES = [
  PeopleModule,
  PersonMergeModule,
  AccountsModule,
  AntiAbuseModule,
  PasswordCheckModule,
  LoginEventsModule,
  ClubsModule,
  ClubsApiModule,
  ClubLooksModule,
  OnboardingModule,
  ClubSetupModule,
  ClubTypesModule,
  RolesModule,
  ClubRolesModule,
  AdministratorsModule,
  ClubProfilesModule,
  GroupsModule,
  MembershipsModule,
  GuardianshipsModule,
  FamiliesModule,
  JoiningModule,
  MembersModule,
  ActivitiesModule,
  EventsModule,
  CalendarModule,
  ChatModule,
  DocumentsModule,
  AnnouncementsModule,
  AutomationsModule,
  WatchesModule,
  MeetingsModule,
  CarpoolsModule,
  ExpensesModule,
  BookingsModule,
  DutiesModule,
  DutyBuyoutsModule,
  PluginsModule,
  GrantsModule,
  BackgroundChecksModule,
  ProgrammesModule,
  SizesModule,
  DietaryModule,
  AccountingModule,
  PaymentsModule,
  FeesModule,
  CashDesksModule,
  BudgetsModule,
  MatchesModule,
  ActivityProfilesModule,
  RepertoireModule,
  BadgesModule,
  PublicPagesModule,
  TrainingLibraryModule,
  PersonPicturesModule,
  ProtectionModule,
  PersonProfilesModule,
  NotificationsModule,
  PrivacyModule,
  AuditModule,
  BackupsModule,
  HostingModule,
  OpsConsoleModule,
  PlatformMessagesModule,
  TestServerModule,
  SupportModule,
];

@Module({ imports: MODULES, exports: MODULES })
export class DomainModule {}
