// SPDX-License-Identifier: AGPL-3.0-only
// The core domain services wired by hand (the same graph Nest builds in
// DomainModule), for code that runs without Nest: the demo seed
// (src/seed) and integration tests (testing/services.ts).

import type { Database } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { inAppSignatureProvider } from "@laganda/server-kit/signatures";
import { DOCUMENT_DEFAULT_CLUB_LIMIT_BYTES } from "@laganda/shared";

import { AccountingService, YearAdoptionService } from "./modules/accounting/index.ts";
import { AccountsService } from "./modules/accounts/index.ts";
import { ActivitiesService, AttendanceService } from "./modules/activities/index.ts";
import { ActivityProfilesService } from "./modules/activity-profiles/index.ts";
import { AdministratorsService } from "./modules/administrators/index.ts";
import { AnnouncementsService } from "./modules/announcements/index.ts";
import { PublicPersonPresenter } from "./modules/authorization/index.ts";
import { BackgroundChecksService } from "./modules/background-checks/index.ts";
import { BadgesService } from "./modules/badges/index.ts";
import { BookingsService } from "./modules/bookings/index.ts";
import { CarpoolsService } from "./modules/carpools/index.ts";
import { CashDesksService } from "./modules/cash-desks/index.ts";
import { ChatService, SafeguardingService } from "./modules/chat/index.ts";
import { ClubLooksService } from "./modules/club-looks/index.ts";
import { ClubProfilesService } from "./modules/club-profiles/index.ts";
import { ClubTypesService } from "./modules/club-types/index.ts";
import { ClubsService } from "./modules/clubs/index.ts";
import { DietaryService } from "./modules/dietary/index.ts";
import { DocumentsService, GoverningService } from "./modules/documents/index.ts";
import { DutiesService } from "./modules/duties/index.ts";
import { DutyBuyoutsService } from "./modules/duty-buyouts/index.ts";
import { EventsService } from "./modules/events/index.ts";
import { ExpensesService, PayoutsService } from "./modules/expenses/index.ts";
import { FEE_OBLIGATIONS, FeesService } from "./modules/fees/index.ts";
import { GroupPartsService, GroupsService } from "./modules/groups/index.ts";
import { GuardianshipsService } from "./modules/guardianships/index.ts";
import {
  InvitationsService,
  JoinRequestsService,
  WaitlistsService,
} from "./modules/joining/index.ts";
import { MatchesService, MatchNotesService } from "./modules/matches/index.ts";
import { MeetingsService } from "./modules/meetings/index.ts";
import {
  MemberImportsService,
  MemberIntakeService,
  MembersService,
} from "./modules/members/index.ts";
import { MembershipsService } from "./modules/memberships/index.ts";
import { OnboardingService } from "./modules/onboarding/index.ts";
import { PaymentsService } from "./modules/payments/index.ts";
import { PeopleService } from "./modules/people/index.ts";
import { PersonMergeService } from "./modules/person-merge/index.ts";
import { PluginRegistry, PluginsService } from "./modules/plugins/index.ts";
import {
  ClubPrivacyService,
  ConsentsService,
  DataExportsService,
  ErasureService,
  LeavingService,
  type OutstandingObligationsProvider,
  PrivacyCasesService,
} from "./modules/privacy/index.ts";
import { ProgrammesService } from "./modules/programmes/index.ts";
import {
  PublicPagesCache,
  PublicPagesService,
  PublicPostsService,
  PublicReader,
  PublicSiteSettingsService,
} from "./modules/public-pages/index.ts";
import { RealtimeBus, RealtimePublisher } from "./modules/realtime/index.ts";
import { RepertoireService } from "./modules/repertoire/index.ts";
import { ClubRolesService, RolesService } from "./modules/roles/index.ts";
import { SupportService } from "./modules/support/index.ts";
import {
  SharedContentService,
  TrainingLibraryService,
  TrainingPlansService,
  TrainingSharingService,
} from "./modules/training-library/index.ts";
import type { FieldEncryption } from "./platform/crypto/field-encryption.ts";
import { BUNDLED_PLUGINS, bundledPlugins } from "./plugins.ts";

export interface CoreServices {
  encryption: FieldEncryption;
  people: PeopleService;
  merge: PersonMergeService;
  accounts: AccountsService;
  clubs: ClubsService;
  onboarding: OnboardingService;
  roles: RolesService;
  /** Club-defined roles (P1.15 A2). */
  clubRoles: ClubRolesService;
  /** Club types and their templates (P1.15 B). */
  clubTypes: ClubTypesService;
  /** At least two administrators; suspensions (P1.15 A3). */
  administrators: AdministratorsService;
  profiles: ClubProfilesService;
  /** What the groups are, and the tools the club uses (P3.23). */
  activityProfiles: ActivityProfilesService;
  groups: GroupsService;
  groupParts: GroupPartsService;
  repertoire: RepertoireService;
  badges: BadgesService;
  trainingLibrary: TrainingLibraryService;
  /** What clubs share of it with each other (P3.13 part C). */
  trainingSharing: TrainingSharingService;
  /** What is shared with everyone, and reports of shared content (part D). */
  sharedContent: SharedContentService;
  /** Training plans on activities and series (P3.13). */
  trainingPlans: TrainingPlansService;
  memberships: MembershipsService;
  guardianships: GuardianshipsService;
  joinRequests: JoinRequestsService;
  waitlists: WaitlistsService;
  invitations: InvitationsService;
  intake: MemberIntakeService;
  imports: MemberImportsService;
  activities: ActivitiesService;
  attendance: AttendanceService;
  events: EventsService;
  /** Dietary needs (P3.4): sealed with the global key. */
  dietary: DietaryService;
  /** Chat (P2.1); real-time events stay in this process (no Valkey). */
  chat: ChatService;
  checks: BackgroundChecksService;
  /** Reports, safeguarding cases and mutes (P2.1 part B). */
  safeguarding: SafeguardingService;
  /** The file archive (P2.2): the installation's default storage limit per club. */
  documents: DocumentsService;
  governing: GoverningService;
  matches: MatchesService;
  matchNotes: MatchNotesService;
  meetings: MeetingsService;
  /** Bookkeeping (P3.5): no exchange-rate fetching here (rates are given). */
  accounting: AccountingService;
  yearAdoption: YearAdoptionService;
  carpools: CarpoolsService;
  expenses: ExpensesService;
  bookings: BookingsService;
  /** Payout accounts and paying claims (P3.9). */
  payouts: PayoutsService;
  payments: PaymentsService;
  fees: FeesService;
  cashDesks: CashDesksService;
  dutyBuyouts: DutyBuyoutsService;
  duties: DutiesService;
  /** Programmes and templates (P2.9). */
  programmes: ProgrammesService;
  announcements: AnnouncementsService;
  consents: ConsentsService;
  clubPrivacy: ClubPrivacyService;
  /** Questions about personal data (P3.31). */
  privacyCases: PrivacyCasesService;
  publicPages: PublicPagesService;
  publicSite: PublicSiteSettingsService;
  clubLooks: ClubLooksService;
  publicPosts: PublicPostsService;
  leaving: LeavingService;
  /** The clubs' cases with the support (P3.26 part D). */
  support: SupportService;
  dataExports: DataExportsService;
  erasure: ErasureService;
}

export function createCoreServices(
  db: Database,
  options: {
    encryption: FieldEncryption;
    defaultCountry?: string;
    invitationTokenKey?: string;
    /** NOTIFICATION_TOKEN_KEY: an answer by email to somebody without an account (P3.31). */
    tokenKey?: string | undefined;
    webUrl?: string;
    storage?: ObjectStorage | null;
    /** What members owe their clubs (P1.8a; tests register a fake). */
    obligations?: readonly OutstandingObligationsProvider[];
    /** Days before a scheduled erasure runs (ERASURE_GRACE_DAYS, P1.8b). */
    erasureGraceDays?: number;
  },
): CoreServices {
  const { encryption } = options;
  const people = new PeopleService(db, encryption);
  const clubs = new ClubsService(db);
  const clubLooks = new ClubLooksService(db, { storage: options.storage ?? null });
  const roles = new RolesService(db, clubs);
  const profiles = new ClubProfilesService(db);
  const activityProfiles = new ActivityProfilesService(db, clubs);
  const groups = new GroupsService(db, clubs, activityProfiles);
  const documents = new DocumentsService(db, {
    storage: options.storage ?? null,
    clubLimitBytes: () => Promise.resolve(DOCUMENT_DEFAULT_CLUB_LIMIT_BYTES),
  });
  const groupParts = new GroupPartsService(db);
  const memberships = new MembershipsService(db, {
    clubs,
    profiles,
    groups,
    activityProfiles,
    roles,
  });
  const defaultCountry = options.defaultCountry ?? "SE";
  const accounts = new AccountsService(db, {
    people,
    memberships,
    clubs,
    defaultCountry,
    invitationTokenKey: options.invitationTokenKey,
  });
  const clubTypes = new ClubTypesService(db);
  const clubRoles = new ClubRolesService(db, clubs, roles, clubTypes);
  const joinRequests = new JoinRequestsService(db, { clubs, groups, memberships, accounts });
  const invitations = new InvitationsService(db, {
    clubs,
    groups,
    memberships,
    roles,
    clubRoles,
    accounts,
    joinRequests,
    tokenKey: options.invitationTokenKey,
    webUrl: options.webUrl ?? "https://laganda.localhost",
  });
  const waitlists = new WaitlistsService(db, { clubs, groups, memberships, accounts });
  const guardianships = new GuardianshipsService(db, {
    people,
    accounts,
    memberships,
    tokenKey: options.invitationTokenKey,
  });
  const intake = new MemberIntakeService(db, {
    people,
    memberships,
    groups,
    guardianships,
    accounts,
    clubs,
  });
  const activities = new ActivitiesService(db, clubs, activityProfiles);
  const trainingLibrary = new TrainingLibraryService(db, {
    storage: options.storage ?? null,
    webUrl: options.webUrl ?? "https://laganda.localhost",
  });
  const trainingSharing = new TrainingSharingService(db, { library: trainingLibrary, clubs });
  const trainingPlans = new TrainingPlansService(db, {
    activities,
    library: trainingLibrary,
    profiles: activityProfiles,
  });
  trainingPlans.registerWithActivities();
  const attendance = new AttendanceService(db, { clubs, people, memberships, groupParts });
  const events = new EventsService(db, { clubs, activities, attendance, encryption });
  const consents = new ConsentsService(db, { clubs });
  const clubPrivacy = new ClubPrivacyService(db, { clubs });
  const governing = new GoverningService(db, {
    privacy: clubPrivacy,
    signer: inAppSignatureProvider(),
    storage: options.storage ?? null,
    isMember: (tx, clubId, personId) => memberships.isMemberInTx(tx, clubId, personId),
  });
  const carpools = new CarpoolsService(db, { guardianships });
  // Background checks (P2.8): the bundled plugins' declarations; records are
  // written by the seed directly (no plugin calls without the API).
  const checks = new BackgroundChecksService(db, { registry: new PluginRegistry(BUNDLED_PLUGINS) });
  const duties = new DutiesService(db, { clubs, checks });
  const matches = new MatchesService(db, {
    activities,
    attendance,
    clubs,
    groups,
    profiles: activityProfiles,
    memberships,
    roles: clubRoles,
    realtime: new RealtimePublisher(new RealtimeBus(undefined)),
  });
  const meetings = new MeetingsService(db, { clubs, memberships, governing });
  const accounting = new AccountingService(db);
  // Money (P3.6–P3.9): every bundled plugin, the fake payments too.
  const registry = new PluginRegistry(bundledPlugins(false));
  const plugins = new PluginsService(db, { registry, clubs, encryption });
  const payments = new PaymentsService(db, {
    plugins,
    registry,
    accounting,
    publicApiUrl: "https://api.laganda.localhost",
    storage: options.storage ?? null,
  });
  const fees = new FeesService(db, { accounting, payments, storage: options.storage ?? null });
  fees.registerWithPayments();
  const cashDesks = new CashDesksService(db, { accounting, payments, documents, fees });
  cashDesks.registerWithPayments();
  const dutyBuyouts = new DutyBuyoutsService(db, {
    accounting,
    cashDesks,
    clubs,
    duties,
    fees,
    payments,
  });
  dutyBuyouts.registerWithPayments();
  return {
    checks,
    encryption,
    carpools,
    programmes: new ProgrammesService(db, { clubs, activities, duties, events, carpools }),
    // Seed and tests: every feature is entitled (the API checks the plan).
    bookings: new BookingsService(db, { activities, clubs, people }),
    expenses: new ExpensesService(db, {
      carpools,
      clubs,
      entitlements: { has: () => Promise.resolve(true) },
      cashDesks,
      documents,
      accounting,
    }),
    // Without a cache: every read is the database's.
    publicPages: new PublicPagesService(db, {
      entitlements: { has: () => Promise.resolve(true) },
      cache: new PublicPagesCache(undefined),
      reader: new PublicReader(new PublicPersonPresenter()),
      storage: options.storage ?? null,
    }),
    publicSite: new PublicSiteSettingsService(db, {
      clubs,
      roles: clubRoles,
      looks: clubLooks,
    }),
    clubLooks,
    payouts: new PayoutsService(db, {
      accounting,
      cashDesks,
      clubs,
      fees,
      people,
      plugins,
      registry,
      encryption,
    }),
    payments,
    fees,
    cashDesks,
    dutyBuyouts,
    publicPosts: new PublicPostsService(db, { documents, storage: options.storage ?? null }),
    duties,
    activityProfiles,
    groupParts,
    badges: new BadgesService(db, { members: groupParts, profiles: activityProfiles }),
    trainingLibrary,
    trainingSharing,
    sharedContent: new SharedContentService(db, {
      library: trainingLibrary,
      storage: options.storage ?? null,
      webUrl: options.webUrl ?? "https://laganda.localhost",
    }),
    trainingPlans,
    repertoire: new RepertoireService(db, { documents, groups, profiles: activityProfiles }),
    matches,
    matchNotes: new MatchNotesService(db, {
      matches,
      roles: clubRoles,
      storage: options.storage ?? null,
    }),
    activities,
    attendance,
    events,
    dietary: new DietaryService(db, { encryption, accounts, memberships, events }),
    chat: new ChatService(db, {
      publisher: new RealtimePublisher(new RealtimeBus(undefined)),
      clubs,
      groups,
      checks,
    }),
    safeguarding: new SafeguardingService(db, {
      publisher: new RealtimePublisher(new RealtimeBus(undefined)),
    }),
    announcements: new AnnouncementsService(db, { emailsPerClubDay: 0 }),
    documents,
    consents,
    clubPrivacy,
    privacyCases: new PrivacyCasesService(db, {
      clubs,
      roles,
      encryption,
      tokenKey: options.tokenKey,
    }),
    governing,
    meetings,
    accounting,
    yearAdoption: new YearAdoptionService(db, {
      accounting,
      meetings,
      signer: inAppSignatureProvider(),
    }),
    support: new SupportService(db, {
      encryption,
      clubs,
      groups,
      members: new MembersService(db, options.storage ?? null, {
        exportsPerPersonPerDay: 0,
        exportsPerClubPerDay: 0,
      }),
      people,
      roles: clubRoles,
      version: "seed",
    }),
    dataExports: new DataExportsService(db, { storage: options.storage ?? null }),
    erasure: new ErasureService(db, {
      graceDays: options.erasureGraceDays ?? 14,
      obligations: options.obligations ?? [FEE_OBLIGATIONS],
    }),
    leaving: new LeavingService(db, {
      clubs,
      roles,
      groups,
      memberships,
      joinRequests,
      events,
      consents,
      obligations: options.obligations ?? [FEE_OBLIGATIONS],
    }),
    people,
    merge: new PersonMergeService(db, { people, profiles }),
    accounts,
    clubs,
    onboarding: new OnboardingService(db, {
      clubs,
      clubTypes,
      memberships,
      roles,
      people,
      accounts,
      invitations,
      defaultCountry,
    }),
    joinRequests,
    waitlists,
    invitations,
    roles,
    clubRoles,
    clubTypes,
    administrators: new AdministratorsService(db),
    profiles,
    groups,
    memberships,
    guardianships,
    intake,
    imports: new MemberImportsService(
      db,
      {
        storage: options.storage ?? null,
        encryption,
        intake,
        people,
        clubs,
        groups,
        profiles,
      },
      { importsPerClubPerDay: 1000, invitationsPerClubPerDay: 10_000, batchConcurrency: 4 },
    ),
  };
}
