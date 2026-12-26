// SPDX-License-Identifier: AGPL-3.0-only
// Server-side data for pages and layouts: the session and API reads, each
// at most once per request (React cache), validated with the shared Zod
// schemas. API problems become the matching page: 401 → login, 404 → the
// not-found page, 403 → the forbidden page.

import {
  AccountDeletionPreviewSchema,
  AccountingObjectListSchema,
  AccountingSettingsSchema,
  ActivityCancellationSchema,
  ActivityDefaultsSchema,
  ActivityDetailSchema,
  type ActivityPage,
  ActivityPageSchema,
  ActivityProfileListSchema,
  ActivityTrainingPlansSchema,
  ActivityWorksSchema,
  AdministratorsOverviewSchema,
  AdultGuardiansSchema,
  AgendaSchema,
  AgendaTemplateListSchema,
  AnnouncementArchiveSchema,
  AnnouncementBoardSchema,
  AnnouncementDetailSchema,
  type AnnouncementPreview,
  AnnouncementPreviewSchema,
  AnnouncementRecipientsSchema,
  AppletListSchema,
  AppletPageSchema,
  AppletSchema,
  AssignableRolesSchema,
  AssignmentsSchema,
  AttendanceSchema,
  AuditPageSchema,
  AutomationInstallationListSchema,
  AutomationInstallationSchema,
  AutomationMessageSchema,
  AutomationPreviewSchema,
  AutomationRunPageSchema,
  AutomationTriggerListSchema,
  BackgroundCheckOverviewSchema,
  BackgroundCheckRequirementsSchema,
  BackupStatusResponseSchema,
  BadgeListSchema,
  BalanceSheetSchema,
  BillingAccountResponseSchema,
  BookingCalendarSchema,
  type BookingCheck,
  type BookingCheckInput,
  BookingCheckSchema,
  BookingPlaceListSchema,
  BookingRequestPageSchema,
  BookingRequestSchema,
  BookingSetupSchema,
  BudgetCategoryListSchema,
  BudgetFollowUpSchema,
  BudgetPageSchema,
  BudgetPaperListSchema,
  BudgetSettingsSchema,
  BudgetSheetSchema,
  BudgetVersionListSchema,
  CalendarFeedListSchema,
  CarpoolAgeSchema,
  CarpoolSchema,
  CarpoolSettingsSchema,
  CarpoolStatsSchema,
  CarpoolSummariesSchema,
  type CarpoolSummary,
  CashDeskCategoryListSchema,
  CashDeskContributionPageSchema,
  CashDeskContributionPreviewSchema,
  CashDeskContributionSchema,
  CashDeskEntryPageSchema,
  CashDeskFamilySummarySchema,
  CashDeskOverviewSchema,
  CashDeskReconciliationPageSchema,
  type Challenge,
  challengeOf,
  ChatDetailSchema,
  ChatListSchema,
  ChatMessagePageSchema,
  ChatMuteListSchema,
  ChatPageSchema,
  ChatReportDetailSchema,
  ChatReportMessagesSchema,
  ChatReportPageSchema,
  ClaimableDrivesSchema,
  ClubCreationRequestListSchema,
  ClubDetailSchema,
  ClubDuplicatesSchema,
  ClubGuardiansSchema,
  ClubLookSettingsSchema,
  ClubPaymentPageSchema,
  ClubPaymentSchema,
  ClubPlansSchema,
  ClubPluginListSchema,
  ClubPrivacySchema,
  ClubProfileViewsSchema,
  ClubSearchResultSchema,
  ClubSetupSchema,
  ClubTypeListSchema,
  ClubTypeSchema,
  ClubWaitlistsSchema,
  type CollectionRule,
  CollectionSchema,
  ConsentTextVersionsSchema,
  DataExportsPageSchema,
  DecisionsPageSchema,
  DietaryListSchema,
  DirectChatAccessSchema,
  DocumentDetailSchema,
  DocumentSeriesPageSchema,
  DutyBuyoutPageSchema,
  DutyQuotaSchema,
  DutySettingsSchema,
  DutyShiftListSchema,
  DutyTypeListSchema,
  EntitlementsResponseSchema,
  EventDetailSchema,
  EventPageSchema,
  EventPaymentsSchema,
  ExpenseClaimPageSchema,
  FamilyDuplicatesSchema,
  FeeCreditPageSchema,
  FeeExemptionListSchema,
  FeeInvoicePageSchema,
  FeeInvoiceRunListSchema,
  FeeInvoiceRunSchema,
  FeeInvoiceSchema,
  FeePayerSchema,
  FeePlanListSchema,
  FeeReminderRunSchema,
  FeeRunDraftPageSchema,
  FeeSettingsSchema,
  FeeSummarySchema,
  FiscalYearAdoptionListSchema,
  FiscalYearListSchema,
  FolderContentSchema,
  FolderPageSchema,
  GoverningDocumentSchema,
  GoverningVersionTextSchema,
  GrantReportSchema,
  GrantSchemeListSchema,
  GroupAppletListSchema,
  GroupArchivePreviewSchema,
  GroupAttendanceSchema,
  GroupBadgesSchema,
  GroupBudgetLinesSchema,
  GroupBudgetSchema,
  GroupCalendarSchema,
  GroupCandidateListSchema,
  GroupCashDeskSchema,
  GroupConsentsSchema,
  GroupDetailSchema,
  GroupDutySettingsSchema,
  GroupFeesSchema,
  type GroupList,
  GroupListSchema,
  GroupMatchFormatsSchema,
  GroupMemberListSchema,
  GroupPartsSchema,
  GroupProfileSchema,
  GroupPublicPageSchema,
  GroupSeasonListSchema,
  GroupTreeSchema,
  GroupWaitlistSchema,
  GuardianInvitationLookupSchema,
  HistoryPageSchema,
  IncomeStatementSchema,
  InstalledPluginListSchema,
  InvitationListSchema,
  type InvitationLookup,
  InvitationLookupSchema,
  InvitationOptionsSchema,
  InviteesSchema,
  InvoiceDetailSchema,
  InvoicePageSchema,
  isUuid,
  JoinRequestListSchema,
  JournalSchema,
  LeadersChatSchema,
  LeavePreviewSchema,
  LedgerAccountPageSchema,
  LedgerSchema,
  LocationConflictsSchema,
  type LocationList,
  LocationListSchema,
  ManagerListSchema,
  MatchDocumentationSchema,
  MatchFormatListSchema,
  MatchNoteListSchema,
  MatchRuleNoteSchema,
  MemberExportListSchema,
  MemberImportListSchema,
  MemberImportRowPageSchema,
  MemberImportSchema,
  MeResponseSchema,
  MessageAutomationsSchema,
  MoneySummarySchema,
  MyBackgroundChecksSchema,
  MyCarpoolListSchema,
  MyCarpoolSettingsSchema,
  MyClubCreationRequestsSchema,
  MyClubsSchema,
  MyConsentsSchema,
  MyDietarySchema,
  MyDocumentPageSchema,
  MyDutiesSchema,
  MyEventsSchema,
  MyFeesSchema,
  MyGroupPermissionsSchema,
  MyGroupsSchema,
  MyHandoversSchema,
  MyJoinRequestsSchema,
  MyPaymentsSchema,
  MyPayoutAccountSchema,
  MyPermissionsSchema,
  MyPlatformMessageSchema,
  MyPrivacyCasePageSchema,
  MyPrivacyCaseSchema,
  MyProfileSchema,
  MyProgrammesSchema,
  MyReopeningRequestListSchema,
  MySignatureRequestListSchema,
  MySizesSchema,
  MyTaskPageSchema,
  MyWaitlistsSchema,
  MyWardsSchema,
  NoticeAttachmentListSchema,
  NotificationListSchema,
  NotificationSettingsResponseSchema,
  OpenGroupsSchema,
  OperatorActionPageSchema,
  OperatorListSchema,
  OperatorSubscriptionPageSchema,
  OpsAppletsSchema,
  OpsClubPageSchema,
  OpsClubSchema,
  OpsDatabaseReportSchema,
  OpsHostingOrganizationSchema,
  OpsJobsSchema,
  OpsMessageClubListSchema,
  OpsOverviewSchema,
  OpsSupportCasePageSchema,
  OpsSupportCaseSchema,
  OpsSuspensionListSchema,
  OpsWatchSourcePageSchema,
  parseChallengeSolution,
  PaymentPageSchema,
  PaymentRequestSchema,
  type PayoutBatchInput,
  PayoutBatchPageSchema,
  PayoutBatchPreviewSchema,
  PayoutBatchSchema,
  type PayoutPaymentList,
  PayoutPaymentListSchema,
  PermissionCatalogueSchema,
  PermissionHolderPageSchema,
  PersonBadgesSchema,
  PersonConsentsSchema,
  PersonProfileSchema,
  PictureStateSchema,
  PlanListSchema,
  PlatformMessagePageSchema,
  PlatformMessageSchema,
  PlayingTimeSummarySchema,
  PostListSchema,
  PostSchema,
  PrivacyCaseDetailSchema,
  PrivacyCasePageSchema,
  type PrivacyCaseState,
  PrivacyMessagePageSchema,
  PrivacyOverviewSchema,
  PrivacyPolicySchema,
  ProfileViewPageSchema,
  ProgrammeDetailSchema,
  ProgrammeListSchema,
  type ProgrammePreview,
  ProgrammePreviewSchema,
  ProgrammeTemplateListSchema,
  ProgrammeTemplateSchema,
  ProgrammeTimelineSchema,
  PublicAppearanceListSchema,
  PublicContactSettingListSchema,
  type PublicMarkItem,
  PublicMarkSchema,
  PublicSiteSchema,
  PublicSiteSettingsSchema,
  PushDeviceListSchema,
  ReachedMemberListSchema,
  RegisterFacetsSchema,
  RegisterPageSchema,
  RegistrationListSchema,
  ReopeningListSchema,
  ReopeningSignerListSchema,
  ResponseListSchema,
  ResponseSummarySchema,
  RoleAssignmentListSchema,
  RoleListSchema,
  RoleMatrixSchema,
  RolePreviewSchema,
  SchedulePageSchema,
  SeasonListSchema,
  SeriesInviteesSchema,
  type SeriesPreviewInput,
  SeriesPreviewResultSchema,
  SeriesSchema,
  SeriesTrainingPlansSchema,
  SessionListSchema,
  SharedContentReportListSchema,
  SharedContentReportSchema,
  SharedTrainingItemListSchema,
  SharedTrainingItemSchema,
  SizesListSchema,
  StorageSchema,
  SubscriptionResponseSchema,
  SupportCasePageSchema,
  SupportCaseSchema,
  SupportGroupsViewSchema,
  SupportMembersViewSchema,
  SupportRolesViewSchema,
  SupportSettingsViewSchema,
  type SupportView,
  SuspensionReviewSchema,
  SuspiciousNetworkPageSchema,
  TestServerUserPageSchema,
  TrainingItemListSchema,
  TrainingItemSchema,
  TrialBalanceSchema,
  TrustedPeopleSchema,
  UnconfirmedClubsSchema,
  UnreadCountSchema,
  VatReportSchema,
  VersionResponseSchema,
  VoucherPageSchema,
  VoucherSchema,
  VoucherSeriesListSchema,
  WaitlistSummarySchema,
  WardErasurePreviewSchema,
  WardGuardiansSchema,
  WatchItemPageSchema,
  WatchListSchema,
  WatchSourceListSchema,
  WatchUnreadCountSchema,
  type Work,
  type WorkList,
  WorkListSchema,
  type z,
} from "@laganda/shared";
import { cookies, headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { cache } from "react";

import { apiFetch } from "./api.ts";
import { SESSION_COOKIE } from "./cookies.ts";
import { type FormDraft, loadFormDraft } from "./form-drafts.ts";
import { isHelpPath } from "./help-path.ts";
import { problemCode } from "./problem-code.ts";
import { freshSession, loadSession, type Session } from "./sessions.ts";
import { isValkeyUnavailable, UNAVAILABLE_PATH } from "./valkey.ts";

/** Set by the proxy (src/proxy.ts): the requested path and query, for returnTo and the current club. */
export const PATH_HEADER = "x-laganda-path";

export const currentPath = cache(
  async (): Promise<string> => (await headers()).get(PATH_HEADER) ?? "/",
);

export const getSession = cache(async (): Promise<Session | null> => {
  // Public pages are the same for everyone (P3.14): the session cookie is not even read.
  if (isHelpPath(await currentPath())) return null;
  try {
    const loaded = await loadSession((await cookies()).get(SESSION_COOKIE)?.value);
    return loaded ? await freshSession(loaded) : null;
  } catch (error) {
    // The session store cannot be reached (P1.14): a readable page, not an error overlay.
    if (!isValkeyUnavailable(error)) throw error;
    const path = await currentPath();
    if (path.startsWith(UNAVAILABLE_PATH)) return null;
    redirect(`${UNAVAILABLE_PATH}?returnTo=${encodeURIComponent(path)}`);
  }
});

/**
 * What the form held when its save failed or a row was added without
 * JavaScript (?error or ?draft, P1.6b); null otherwise.
 */
export async function formDraft(
  action: string,
  query: Record<string, string | string[] | undefined>,
): Promise<FormDraft | null> {
  if (query.error === undefined && query.draft === undefined) return null;
  const session = await getSession();
  return session ? loadFormDraft(session.id, action) : null;
}

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  return session;
}

/** An unexpected API answer (5xx, malformed): the error boundary shows it with its request ID. */
export class ApiResponseError extends Error {
  readonly status: number;
  readonly requestId: string | null;

  constructor(status: number, requestId: string | null) {
    super(`API answered ${status}`);
    this.name = "ApiResponseError";
    this.status = status;
    this.requestId = requestId;
  }
}

async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  options: { nullOn?: readonly number[] } = {},
): Promise<z.infer<S> | null> {
  const session = await requireSession();
  const res = await apiFetch(path, session.record, {
    onBehalfOf: session.record.viewingAs ?? null,
  });
  if (res.ok) return schema.parse(await res.json());
  if (options.nullOn?.includes(res.status)) return null;
  if (res.status === 401) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  if (res.status === 404) notFound();
  if (res.status === 403) forbidden();
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}

async function required<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> {
  return (await apiGet(path, schema)) as z.infer<S>;
}

/** Route parameters that are not IDs cannot exist. */
export function requireId(value: string): string {
  if (!isUuid(value)) notFound();
  return value;
}

export const getMe = cache(() => required("/api/v1/me", MeResponseSchema));
export const getMyClubs = cache(() => required("/api/v1/me/clubs", MyClubsSchema));
export const getMyWards = cache(() => required("/api/v1/me/wards", MyWardsSchema));
export const getMyGroups = cache(() => required("/api/v1/me/groups", MyGroupsSchema));
export const getSessions = cache(() => required("/api/v1/me/sessions", SessionListSchema));

// Notifications (P1.7): always the logged-in person's, also when viewing as a ward.
/** The badge on the bell; null when the API cannot say (the frame still renders). */
export const getUnreadCount = cache(async (): Promise<number | null> => {
  const session = await requireSession();
  try {
    const res = await apiFetch("/api/v1/me/notifications/unread-count", session.record);
    return res.ok ? UnreadCountSchema.parse(await res.json()).count : null;
  } catch {
    return null;
  }
});
export const getNotifications = cache((cursor: string | null, unread: boolean) => {
  const query = new URLSearchParams();
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  if (unread) query.set("unread", "true");
  return required(`/api/v1/me/notifications?${query}`, NotificationListSchema);
});
export const getNotificationSettings = cache(() =>
  required("/api/v1/me/notification-settings", NotificationSettingsResponseSchema),
);
/** What clubs' automations send the reader and their children, beside the settings (P3.10). */
export const getMessageAutomations = cache(() =>
  required("/api/v1/me/message-automations", MessageAutomationsSchema),
);
export const getPushDevices = cache(() =>
  required("/api/v1/me/push-devices", PushDeviceListSchema),
);
// Chat (P2.1): "Mina chattar", a group's and the club's channels, a chat and its messages.
export const getMyChats = cache((cursor: string | null) => {
  const query = new URLSearchParams({ limit: "100" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/me/chats?${query}`, ChatPageSchema);
});
export const getGroupChats = cache((clubId: string, groupId: string) =>
  required(`/api/v1/clubs/${clubId}/groups/${groupId}/chats`, ChatListSchema),
);
/** The group's chats, or null when the viewer may not see them or the club or its plan has no chat. */
export const getGroupChatsIfAllowed = cache((clubId: string, groupId: string) =>
  apiGet(`/api/v1/clubs/${clubId}/groups/${groupId}/chats`, ChatListSchema, {
    nullOn: [402, 403, 404],
  }),
);
/** Whether the viewer may send the person a direct message; null when the club or its plan has no chat. */
export const getDirectChatIfAllowed = cache((clubId: string, personId: string) =>
  apiGet(`/api/v1/clubs/${clubId}/direct-chats/${personId}`, DirectChatAccessSchema, {
    nullOn: [402, 403, 404],
  }),
);
/** Whether the viewer may write to the group's leaders; null when the club or its plan has no chat. */
export const getLeadersChatIfAllowed = cache((clubId: string, groupId: string) =>
  apiGet(`/api/v1/clubs/${clubId}/groups/${groupId}/leaders-chat`, LeadersChatSchema, {
    nullOn: [402, 403, 404],
  }),
);
export const getClubChannels = cache((clubId: string) =>
  required(`/api/v1/clubs/${clubId}/chats`, ChatListSchema),
);
export const getChat = cache((clubId: string, chatId: string) =>
  required(`/api/v1/clubs/${clubId}/chats/${chatId}`, ChatDetailSchema),
);
export const getChatMessages = cache((clubId: string, chatId: string, cursor: string | null) => {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(
    `/api/v1/clubs/${clubId}/chats/${chatId}/messages?${query}`,
    ChatMessagePageSchema,
  );
});
// Privacy (P1.8a).
export const getMyConsents = cache(() => required("/api/v1/me/consents", MyConsentsSchema));
// "Download my data" and erasure (P1.8b): always the logged-in person's own.
export const getDataExports = cache(() =>
  required("/api/v1/me/data-exports?limit=20", DataExportsPageSchema),
);
export const getDeletionPreview = cache(() =>
  required("/api/v1/me/account/deletion", AccountDeletionPreviewSchema),
);
/** A ward's erasure preview, or null if the caller is not their full guardian. */
export const getWardErasure = cache((personId: string) =>
  apiGet(`/api/v1/me/wards/${requireId(personId)}/erasure`, WardErasurePreviewSchema, {
    nullOn: [403, 404],
  }),
);
/** A person's consents in a club, or null if the viewer may not see them. */
export const getPersonConsents = cache((personId: string, clubId: string) =>
  apiGet(
    `/api/v1/people/${requireId(personId)}/consents?clubId=${requireId(clubId)}`,
    PersonConsentsSchema,
    { nullOn: [403, 404] },
  ),
);
export const getGroupConsents = cache((groupId: string, purpose: string | null) =>
  apiGet(
    `/api/v1/groups/${requireId(groupId)}/consents?limit=200${purpose ? `&purpose=${encodeURIComponent(purpose)}` : ""}`,
    GroupConsentsSchema,
    { nullOn: [403] },
  ),
);
export const getClubPrivacy = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/privacy`, ClubPrivacySchema),
);
export const getPrivacyPolicy = cache((clubId: string, version: number | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/privacy-policy${version ? `?version=${version}` : ""}`,
    PrivacyPolicySchema,
  ),
);
export const getSettingDecisions = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/setting-decisions?limit=50`, DecisionsPageSchema),
);
export const getConsentTexts = cache((clubId: string, purpose: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/consent-texts?purpose=${encodeURIComponent(purpose)}`,
    ConsentTextVersionsSchema,
  ),
);
export const getAssignments = cache((clubId: string, personId: string | null) =>
  required(
    `/api/v1/me/clubs/${requireId(clubId)}/assignments${personId && isUuid(personId) ? `?personId=${personId}` : ""}`,
    AssignmentsSchema,
  ),
);
export const getLeavePreview = cache((clubId: string, personId: string | null) =>
  required(
    `/api/v1/me/clubs/${requireId(clubId)}/leave-preview${personId && isUuid(personId) ? `?personId=${personId}` : ""}`,
    LeavePreviewSchema,
  ),
);
export const getClub = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}`, ClubDetailSchema),
);
export const getGroup = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}`, GroupDetailSchema),
);
/** The same for a page about something of the group's, which works without it. */
export const getGroupIfAllowed = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}`, GroupDetailSchema, { nullOn: [403, 404] }),
);
/** The first page of a roster, or null if the viewer may see the group but not who is in it. */
// Sections and collections (P3.20, ADR 0069).
/** The groups below a group (a collection: its groups), up to 200, by level and name. */
export const getGroupTree = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/tree?limit=200`, GroupTreeSchema),
);
/** A collection's picks or rule and the groups they give. */
export const getCollection = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/collection`, CollectionSchema),
);
/** The groups a collection's picks or rule would give (nothing is stored). */
export function getCollectionPreview(
  groupId: string,
  input: { groupIds: string[] } | { rule: CollectionRule },
) {
  return previewPost(
    `/api/v1/groups/${requireId(groupId)}/collection`,
    { ...input, preview: true },
    CollectionSchema,
    "PUT",
  );
}
/** Who a section or collection reaches, a page (for its leaders). */
export const getReachedMembers = cache((groupId: string, cursor: string | null) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/reached-members?limit=100${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    ReachedMemberListSchema,
  ),
);
/** A section's or collection's money, read only. */
export const getMoneySummary = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/money-summary`, MoneySummarySchema),
);
export const getGroupMembers = cache((groupId: string, limit: number) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/members?limit=${limit}`, GroupMemberListSchema, {
    nullOn: [403],
  }),
);
export const getPerson = cache((personId: string, clubId: string | null) =>
  required(
    `/api/v1/people/${requireId(personId)}${clubId && isUuid(clubId) ? `?clubId=${clubId}` : ""}`,
    PersonProfileSchema,
  ),
);

// Profile pictures (P3.3): one's own or a ward's picture of a scope (null: not theirs to change).
export const getPictureState = cache((personId: string, clubId: string | null) =>
  apiGet(
    `/api/v1/people/${requireId(personId)}/picture${clubId && isUuid(clubId) ? `?clubId=${clubId}` : ""}`,
    PictureStateSchema,
    { nullOn: [403, 404] },
  ),
);

// Protected identity (P1.12): who opened a profile, the club's log.
export const getAccessLog = cache((personId: string, cursor: string | null) =>
  required(
    `/api/v1/people/${requireId(personId)}/access-log${cursor && isUuid(cursor) ? `?cursor=${cursor}` : ""}`,
    ProfileViewPageSchema,
  ),
);
export const getClubProfileViews = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/profile-views?${query}`, ClubProfileViewsSchema),
);

/** The club's own look, for those who may change it (ADR 0092). */
export const getClubLook = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/look`, ClubLookSettingsSchema),
);

// Public pages' settings (P3.11, ADR 0077).
export const getPublicSiteSettings = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/public-site`, PublicSiteSettingsSchema),
);
/** The home page as it would be; null while nothing has been chosen. */
export const getPublicSitePreview = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/public-site/preview`, PublicSiteSchema, {
    nullOn: [404, 409],
  }),
);
export const getPublicContactSettings = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/public-contacts`, PublicContactSettingListSchema),
);
export const getGroupPublicPage = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/public-page`, GroupPublicPageSchema),
);
/** A team's posts (P3.11 part B); null for those who may not write there. */
export const getGroupPosts = cache((groupId: string, query: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/public-posts?${query}`, PostListSchema, {
    nullOn: [402, 403, 404],
  }),
);
export const getClubPosts = cache((clubId: string, query: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/public-posts?${query}`, PostListSchema, {
    nullOn: [402, 403],
  }),
);
export const getPost = cache((postId: string) =>
  required(`/api/v1/public-posts/${requireId(postId)}`, PostSchema),
);
/** "Här syns du": where I and my children are on clubs' pages. */
export const getMyAppearances = cache((cursor: string | null) =>
  required(
    `/api/v1/me/public-appearances?limit=20${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    PublicAppearanceListSchema,
  ),
);
/** Whether a single thing is shown; null for those who may not say, or when it cannot be. */
export const getPublicMark = cache((clubId: string, item: PublicMarkItem, sourceId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/public-marks/${item}/${requireId(sourceId)}`,
    PublicMarkSchema,
    { nullOn: [402, 403, 404, 409] },
  ),
);

/** All of a club's groups (for the tree; clubs have tens, rarely hundreds). */
export const getClubGroups = cache(async (clubId: string): Promise<GroupList["items"]> => {
  const items: GroupList["items"] = [];
  let cursor: string | null = null;
  do {
    const page: GroupList = await required(
      `/api/v1/clubs/${requireId(clubId)}/groups?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
      GroupListSchema,
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
});

// Joining (P1.1).
export const getMyProfile = cache(() => required("/api/v1/me/profile", MyProfileSchema));
export const getMyJoinRequests = cache(() =>
  required("/api/v1/me/join-requests", MyJoinRequestsSchema),
);
/** My and my wards' places on waiting lists and pending join requests (P1.6b). */
// Calendar subscriptions (P1.11): never their secrets.
export const getCalendarFeeds = cache(() =>
  required("/api/v1/me/calendar-feeds", CalendarFeedListSchema),
);
export const getMyWaitlists = cache(() => required("/api/v1/me/waitlists", MyWaitlistsSchema));
export const getMyCreationRequests = cache(() =>
  required("/api/v1/me/club-creation-requests", MyClubCreationRequestsSchema),
);
export const getMyHandovers = cache(() =>
  required("/api/v1/me/manager-handovers", MyHandoversSchema),
);
export const searchClubs = cache((q: string, cursor: string | null) => {
  const query = new URLSearchParams({ limit: "20" });
  if (q) query.set("q", q);
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/clubs?${query.toString()}`, ClubSearchResultSchema);
});
export const getClubJoinRequests = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/join-requests?limit=100`, JoinRequestListSchema),
);
export const getClubInvitations = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/invitations?limit=100`, InvitationListSchema),
);
// Club-defined roles (P1.15 A2).
/** The club's administrators, who counts, its state and open suspensions (P1.15 A3). */
export const getAdministrators = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/administrators`, AdministratorsOverviewSchema),
);
export async function getSuspensionReview(clubId: string, suspensionId: string) {
  const session = await requireSession();
  const res = await apiFetch(
    `/api/v1/clubs/${requireId(clubId)}/administrator-suspensions/${requireId(suspensionId)}/review`,
    session.record,
  );
  if (!res.ok) return null;
  return SuspensionReviewSchema.parse(await res.json());
}
export const getClubRoles = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/roles`, RoleListSchema),
);
/** The club's roles, or null without `club.roles.read` (a coach editing a folder's audience). */
/** A page of the role matrix (P2.7c): people with their club roles. */
export const getRoleMatrix = cache(
  (clubId: string, query: { cursor?: string; roleId?: string; include: readonly string[] }) => {
    const params = new URLSearchParams();
    if (query.cursor && isUuid(query.cursor)) params.set("cursor", query.cursor);
    if (query.roleId && isUuid(query.roleId)) params.set("roleId", query.roleId);
    const include = query.include.filter(isUuid).slice(0, 20);
    if (include.length > 0) params.set("include", include.join(","));
    return required(
      `/api/v1/clubs/${requireId(clubId)}/role-matrix?${params.toString()}`,
      RoleMatrixSchema,
    );
  },
);

export const getClubRolesIfAllowed = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/roles`, RoleListSchema, { nullOn: [403] }),
);
export const getPermissionCatalogue = cache(() =>
  required("/api/v1/permissions", PermissionCatalogueSchema),
);
export const getMyPermissions = cache((clubId: string) =>
  required(`/api/v1/me/permissions?clubId=${requireId(clubId)}`, MyPermissionsSchema),
);
/** What I may do in each group of a club, 200 at a time (the function search). */
export const getMyGroupPermissions = cache((clubId: string, cursor: string | null) =>
  required(
    `/api/v1/me/group-permissions?clubId=${requireId(clubId)}&limit=200${cursor ? `&cursor=${cursor}` : ""}`,
    MyGroupPermissionsSchema,
  ),
);
export const getPermissionHolders = cache(
  (clubId: string, permission: string, cursor: string | null) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/permissions/${encodeURIComponent(permission)}/holders?limit=50${
        cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""
      }`,
      PermissionHolderPageSchema,
    ),
);
export const getRoleAssignments = cache((clubId: string, personId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/role-assignments?personId=${requireId(personId)}`,
    RoleAssignmentListSchema,
    { nullOn: [403] },
  ),
);
export const getAssignableRoles = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/assignable-roles`, AssignableRolesSchema, {
    nullOn: [403],
  }),
);
/**
 * The effect of a role change (P1.15 A2; nothing is saved), or null when the
 * caller may not change roles now (no second factor: 403).
 */
export async function getRolePreview(clubId: string, roleId: string, permissions: string[]) {
  const session = await requireSession();
  const res = await apiFetch(
    `/api/v1/clubs/${requireId(clubId)}/roles/${requireId(roleId)}/preview`,
    session.record,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ permissions }),
    },
  );
  if (!res.ok) return null;
  return RolePreviewSchema.parse(await res.json());
}

export const getClubManagers = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/managers`, ManagerListSchema),
);

// Member register (P1.2).
export const getRegister = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/members?${query}`, RegisterPageSchema),
);
export const getRegisterFacets = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/members/facets`, RegisterFacetsSchema),
);
/** Recent exports, or null without a second factor (the API answers 403). */
export const getMemberExports = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/member-exports?limit=50`, MemberExportListSchema, {
    nullOn: [403],
  }),
);

// Adding and importing members (P1.3b). Imports need a second factor: null
// without one (the API answers 403).
export const getMemberImports = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/member-imports?limit=20`, MemberImportListSchema, {
    nullOn: [403],
  }),
);
export const getMemberImport = cache((clubId: string, importId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/member-imports/${requireId(importId)}`,
    MemberImportSchema,
    { nullOn: [403] },
  ),
);
export const getMemberImportRows = cache((clubId: string, importId: string, query: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/member-imports/${requireId(importId)}/rows?${query}`,
    MemberImportRowPageSchema,
  ),
);
/** Adult members for the guardian picker of "Add member" (the first 200 by name). */
export const getAdultMembers = cache((clubId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/members?limit=200&bornTo=${new Date().getUTCFullYear() - 18}`,
    RegisterPageSchema,
  ),
);

// Families (P1.3).
export const getWardGuardians = cache((personId: string) =>
  required(`/api/v1/me/wards/${requireId(personId)}/guardians`, WardGuardiansSchema),
);
export const getTrustedPeople = cache(() =>
  required("/api/v1/me/trusted-people", TrustedPeopleSchema),
);
export const getFamilyDuplicates = cache(() =>
  required("/api/v1/me/duplicates", FamilyDuplicatesSchema),
);
export const getAdultGuardians = cache(() =>
  required("/api/v1/me/adult-guardians", AdultGuardiansSchema),
);
/** A member's guardians as the club sees them, or null without club.guardians.manage. */
export const getClubGuardians = cache((clubId: string, personId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/members/${requireId(personId)}/guardians`,
    ClubGuardiansSchema,
    { nullOn: [403, 404] },
  ),
);
export const getClubDuplicates = cache((clubId: string, cursor: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/duplicates?limit=50${
      cursor && /^[0-9a-f-]{36}:[0-9a-f-]{36}$/.test(cursor) ? `&cursor=${cursor}` : ""
    }`,
    ClubDuplicatesSchema,
  ),
);

// Activities (P1.4). Calendar ranges are ISO instants; the pages pick them.
const rangeQuery = (from: string, to: string) =>
  `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
/** My schedule (and my wards'), across clubs; `query` adds personId/clubId/cursor. */
export const getSchedule = cache((from: string, to: string, query = "") =>
  required(`/api/v1/me/schedule?${rangeQuery(from, to)}&limit=200${query}`, SchedulePageSchema),
);
export const getGroupCalendar = cache((groupId: string, from: string, to: string) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/activities?${rangeQuery(from, to)}&limit=200`,
    GroupCalendarSchema,
  ),
);
/** The group's calendar, or null if the viewer may see the group but not its activities. */
export const getGroupCalendarIfAllowed = cache((groupId: string, from: string, to: string) =>
  apiGet(
    `/api/v1/groups/${requireId(groupId)}/activities?${rangeQuery(from, to)}&limit=200`,
    GroupCalendarSchema,
    { nullOn: [403] },
  ),
);
export const getClubCalendar = cache(
  (clubId: string, from: string, to: string, filter: string): Promise<ActivityPage> =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/activities?${rangeQuery(from, to)}&limit=500${filter}`,
      ActivityPageSchema,
    ),
);
export const getActivity = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}`, ActivityDetailSchema),
);
export const getSeries = cache((seriesId: string) =>
  required(`/api/v1/activity-series/${requireId(seriesId)}`, SeriesSchema),
);
// Responses and attendance (P1.5).
export const getResponseSummary = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}/responses/summary`, ResponseSummarySchema),
);
/** The leaders' list of answers, or null if the viewer may not see it. */
export const getResponseList = cache((activityId: string) =>
  apiGet(`/api/v1/activities/${requireId(activityId)}/responses?limit=200`, ResponseListSchema, {
    nullOn: [403],
  }),
);
/** Who may be called up and who is (#19), or null if the viewer does not lead the activity. */
export const getInvitees = cache((activityId: string, q?: string) =>
  apiGet(
    `/api/v1/activities/${requireId(activityId)}/invitees${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    InviteesSchema,
    { nullOn: [403] },
  ),
);
// A series' call-up and the grid of its coming sessions (P2.10).
export const getSeriesInvitees = cache((seriesId: string, cursor?: string) =>
  apiGet(
    `/api/v1/activity-series/${requireId(seriesId)}/invitees${cursor ? `?cursor=${requireId(cursor)}` : ""}`,
    SeriesInviteesSchema,
    { nullOn: [403] },
  ),
);
// Events with sign-up (P1.6).
export const getClubEvents = cache((clubId: string, from: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/events?from=${encodeURIComponent(from)}&limit=50`,
    EventPageSchema,
  ),
);
export const getGroupEvents = cache((groupId: string, from: string) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/events?from=${encodeURIComponent(from)}&limit=50`,
    EventPageSchema,
  ),
);
export const getEvent = cache((eventId: string) =>
  required(`/api/v1/events/${requireId(eventId)}`, EventDetailSchema),
);
/** The organisers' list, or null if the viewer may not see it. */
export const getEventRegistrations = cache((eventId: string) =>
  apiGet(`/api/v1/events/${requireId(eventId)}/registrations?limit=500`, RegistrationListSchema, {
    nullOn: [403],
  }),
);
export const getMyEvents = cache(() => required("/api/v1/me/events?limit=50", MyEventsSchema));
/** How many are told if it is cancelled (P3.33); read when it is about to be. */
export const getCancellation = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}/cancellation`, ActivityCancellationSchema),
);
/** What a new activity in the group starts with (P3.33). */
export const getActivityDefaults = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/activity-defaults`, ActivityDefaultsSchema),
);
export const getAttendance = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}/attendance`, AttendanceSchema),
);
export const getGroupAttendance = cache(
  (groupId: string, from: string, to: string, cursor: string | null) =>
    required(
      `/api/v1/groups/${requireId(groupId)}/attendance?${rangeQuery(from, to)}&limit=200${
        cursor ? `&cursor=${requireId(cursor)}` : ""
      }`,
      GroupAttendanceSchema,
    ),
);
/** All of a club's locations (archived ones too with `archived`). */
export const getLocations = cache(
  async (clubId: string, archived = false): Promise<LocationList["items"]> => {
    const items: LocationList["items"] = [];
    let cursor: string | null = null;
    do {
      const page: LocationList = await required(
        `/api/v1/clubs/${requireId(clubId)}/locations?limit=200&archived=${archived}${
          cursor ? `&cursor=${cursor}` : ""
        }`,
        LocationListSchema,
      );
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  },
);
export const getLocationConflicts = cache(
  (clubId: string, locationId: string, from: string, to: string) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/locations/${requireId(locationId)}/conflicts?${rangeQuery(from, to)}`,
      LocationConflictsSchema,
    ),
);
/** The sessions a series would have (the form's preview), or the problem's detail code. */
export async function previewSeries(
  groupId: string,
  body: SeriesPreviewInput,
): Promise<z.infer<typeof SeriesPreviewResultSchema> | { error: string }> {
  const session = await requireSession();
  const res = await apiFetch(
    `/api/v1/groups/${requireId(groupId)}/activity-series/preview`,
    session.record,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      onBehalfOf: session.record.viewingAs ?? null,
    },
  );
  if (res.ok) return SeriesPreviewResultSchema.parse(await res.json());
  if (res.status === 401) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  if (res.status === 403) forbidden();
  const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
  return { error: problem?.detail ?? "invalid_input" };
}

/** What a guardian invitation link is for, without a session; null if it is not usable. */
export const lookupGuardianInvitation = cache(async (token: string) => {
  const res = await apiFetch(
    `/api/v1/guardian-invitations/lookup?token=${encodeURIComponent(token)}`,
    null,
    { forwardedFor: (await headers()).get("x-forwarded-for") },
  );
  if (res.ok) return GuardianInvitationLookupSchema.parse(await res.json());
  if (res.status === 409 || res.status === 400 || res.status === 404) return null;
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
});

/** What the viewer may put in an invitation: groups, roles per group, club roles (P1.15 A4). */
export const getInvitationOptions = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/invitation-options`, InvitationOptionsSchema),
);

export type InvitationAnswer =
  | { state: "found"; invitation: InvitationLookup }
  | { state: "invalid" }
  /** Suspicious traffic (S.1): the browser solves the puzzle first. */
  | { state: "challenge"; challenge: Challenge };

/**
 * Which club an invitation is for, without a session, by its link's token or
 * its code. `proof` is a solved challenge, or "none" for a browser without
 * JavaScript (ChallengeGate).
 */
export const lookupInvitation = cache(
  async (secret: string, kind: "token" | "code", proof?: string): Promise<InvitationAnswer> => {
    const res = await apiFetch(
      `/api/v1/invitations/lookup?${kind}=${encodeURIComponent(secret)}`,
      null,
      {
        forwardedFor: (await headers()).get("x-forwarded-for"),
        challenge:
          proof === "none"
            ? "unavailable"
            : proof && parseChallengeSolution(proof)
              ? { solution: proof }
              : null,
      },
    );
    if (res.ok) {
      return { state: "found", invitation: InvitationLookupSchema.parse(await res.json()) };
    }
    const challenge = challengeOf(await res.json().catch(() => null));
    if (challenge) return { state: "challenge", challenge };
    if (res.status === 409 || res.status === 400 || res.status === 404) return { state: "invalid" };
    throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
  },
);

/** Public metadata for the About page; null if the API cannot be reached (the page still renders). */
async function publicMeta<S extends z.ZodType>(
  path: string,
  schema: S,
): Promise<z.infer<S> | null> {
  try {
    const res = await apiFetch(path, null);
    return res.ok ? schema.parse(await res.json()) : null;
  } catch {
    return null;
  }
}
export const getVersion = cache(() => publicMeta("/api/v1/meta/version", VersionResponseSchema));

// History and audit (P1.9, ADR 0042): read only when their page is opened.
// Expected refusals (a period too long, a scope too large, a timeout of the
// history pool) come back as the problem's code for the page to explain.
export type HistoryResult<T> = { page: T; error: null } | { page: null; error: string };

async function historyGet<S extends z.ZodType>(
  path: string,
  schema: S,
): Promise<HistoryResult<z.infer<S>>> {
  const session = await requireSession();
  const res = await apiFetch(path, session.record, { onBehalfOf: null });
  if (res.ok) return { page: schema.parse(await res.json()), error: null };
  if (res.status === 401) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  if (res.status === 404) notFound();
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
    if (body.detail !== "mfa_required") forbidden();
    return { page: null, error: "mfa_required" };
  }
  if ([400, 409, 503].includes(res.status)) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
    return { page: null, error: typeof body.detail === "string" ? body.detail : "error" };
  }
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}

// Plugins and grant reports (P2.7 part C, ADR 0051): the plugins' texts come
// in the page's language (Accept-Language); expected refusals (a second
// factor, a plugin that is off or did not answer, an unknown period) come
// back as the problem's code for the page to explain.
async function localizedGet<S extends z.ZodType>(
  path: string,
  schema: S,
  locale: string,
): Promise<HistoryResult<z.infer<S>>> {
  const session = await requireSession();
  const res = await apiFetch(path, session.record, {
    onBehalfOf: null,
    headers: { "accept-language": locale },
  });
  if (res.ok) return { page: schema.parse(await res.json()), error: null };
  if (res.status === 401) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
  const detail = typeof body.detail === "string" ? body.detail : "error";
  if (res.status === 403) {
    if (detail !== "mfa_required") forbidden();
    return { page: null, error: detail };
  }
  if (res.status === 404 && detail === "not_found") notFound();
  if ([400, 404, 409, 503].includes(res.status)) return { page: null, error: detail };
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}

/** The installation's plugins (operators with a second factor); null for everyone else. */
export const getOpsPlugins = cache(() =>
  apiGet("/api/v1/ops/plugins", InstalledPluginListSchema, { nullOn: [403] }),
);
/** The club's plugins (club.plugins.manage with a second factor). */
export const getClubPlugins = cache((clubId: string, locale: string) =>
  localizedGet(`/api/v1/clubs/${requireId(clubId)}/plugins`, ClubPluginListSchema, locale),
);
/** The enabled grant schemes with their periods; error codes as above. */
export const getGrantSchemes = cache((clubId: string, locale: string) =>
  localizedGet(`/api/v1/clubs/${requireId(clubId)}/grants/schemes`, GrantSchemeListSchema, locale),
);
/** A period's report (evaluated again while a draft). */
export const getGrantReport = cache(
  (clubId: string, key: { pluginId: string; scheme: string; period: string }, locale: string) =>
    localizedGet(
      `/api/v1/clubs/${requireId(clubId)}/grants/report?${new URLSearchParams(key)}`,
      GrantReportSchema,
      locale,
    ),
);

// Bookkeeping (P3.5): read when its pages are opened; expected refusals
// (the books off, a second factor, an unknown period) come back as the
// problem's code for the page to explain.
const books = (clubId: string) => `/api/v1/clubs/${requireId(clubId)}/accounting`;
export const getAccountingSettings = cache((clubId: string, locale: string) =>
  localizedGet(`${books(clubId)}/settings`, AccountingSettingsSchema, locale),
);
export const getFiscalYears = cache((clubId: string, locale: string) =>
  localizedGet(`${books(clubId)}/fiscal-years`, FiscalYearListSchema, locale),
);
/** The active accounts to choose from (a chart has at most 3,000). */
export const getLedgerAccounts = cache((clubId: string) =>
  required(`${books(clubId)}/accounts?active=true&limit=3000`, LedgerAccountPageSchema),
);
/** A page of the whole chart, inactive accounts too, searched by number or name. */
export const getChartOfAccounts = cache((clubId: string, q: string, cursor: string | null) => {
  // Each row has its links: a hundred of them would weigh more than the page may.
  const query = new URLSearchParams({ limit: "50" });
  if (q) query.set("q", q.slice(0, 100));
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`${books(clubId)}/accounts?${query}`, LedgerAccountPageSchema);
});
export const getAccountingObjects = cache((clubId: string) =>
  required(`${books(clubId)}/objects`, AccountingObjectListSchema),
);
export const getVoucherSeries = cache((clubId: string, yearId: string) =>
  required(`${books(clubId)}/fiscal-years/${requireId(yearId)}/series`, VoucherSeriesListSchema),
);
export const getVouchers = cache(
  (clubId: string, yearId: string, status: string | null, cursor: string | null) => {
    const query = new URLSearchParams({ fiscalYearId: requireId(yearId), limit: "50" });
    if (status === "draft" || status === "posted") query.set("status", status);
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return required(`${books(clubId)}/vouchers?${query}`, VoucherPageSchema);
  },
);
export const getVoucher = cache((clubId: string, voucherId: string) =>
  required(`${books(clubId)}/vouchers/${requireId(voucherId)}`, VoucherSchema),
);
const REPORT_SCHEMAS = {
  journal: JournalSchema,
  ledger: LedgerSchema,
  "trial-balance": TrialBalanceSchema,
  "income-statement": IncomeStatementSchema,
  "balance-sheet": BalanceSheetSchema,
  vat: VatReportSchema,
} as const;
/** A report; `query` is the report's own query string (checked by the API). */
export const getAccountingReport = cache(
  <K extends keyof typeof REPORT_SCHEMAS>(
    clubId: string,
    report: K,
    query: string,
    locale: string,
  ) => localizedGet(`${books(clubId)}/reports/${report}?${query}`, REPORT_SCHEMAS[report], locale),
);
export const getYearAdoptions = cache((clubId: string, yearId: string) =>
  required(
    `${books(clubId)}/fiscal-years/${requireId(yearId)}/adoptions`,
    FiscalYearAdoptionListSchema,
  ),
);
export const getYearReopenings = cache((clubId: string, yearId: string) =>
  required(`${books(clubId)}/fiscal-years/${requireId(yearId)}/reopenings`, ReopeningListSchema),
);
/** Who may sign a reopening; null without club.accounting.close. */
export const getReopeningSigners = cache((clubId: string) =>
  apiGet(`${books(clubId)}/reopening-signers`, ReopeningSignerListSchema, { nullOn: [403] }),
);
export const getMyReopeningRequests = cache(() =>
  required("/api/v1/me/reopening-requests", MyReopeningRequestListSchema),
);

/** A detail page's history: path like "groups/<id>" (IDs checked), query with cursor etc. */
export const getHistory = cache((path: string, query: string) =>
  historyGet(`/api/v1/${path}/history?${query}`, HistoryPageSchema),
);
export const getAuditEvents = cache((clubId: string, query: string) =>
  historyGet(`/api/v1/clubs/${requireId(clubId)}/audit-events?${query}`, AuditPageSchema),
);

// Questions about personal data (P3.31, ADR 0091): the list of whoever answers
// them (a second factor), and the person's own.
export const getPrivacyOverview = cache((clubId: string) =>
  historyGet(`/api/v1/clubs/${requireId(clubId)}/privacy/overview`, PrivacyOverviewSchema),
);
export const getPrivacyCases = cache(
  (clubId: string, state: PrivacyCaseState, cursor: string | null) => {
    const query = new URLSearchParams({ state });
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return historyGet(
      `/api/v1/clubs/${requireId(clubId)}/privacy/cases?${query}`,
      PrivacyCasePageSchema,
    );
  },
);
export const getPrivacyCase = cache((clubId: string, caseId: string) =>
  historyGet(
    `/api/v1/clubs/${requireId(clubId)}/privacy/cases/${requireId(caseId)}`,
    PrivacyCaseDetailSchema,
  ),
);
const pageOf = (cursor: string | null) =>
  cursor && isUuid(cursor) ? `?${new URLSearchParams({ cursor })}` : "";
export const getPrivacyCaseMessages = cache(
  (clubId: string, caseId: string, cursor: string | null) =>
    historyGet(
      `/api/v1/clubs/${requireId(clubId)}/privacy/cases/${requireId(caseId)}/messages${pageOf(cursor)}`,
      PrivacyMessagePageSchema,
    ),
);
export const getMyPrivacyCases = cache((cursor: string | null) =>
  required(`/api/v1/me/privacy-cases${pageOf(cursor)}`, MyPrivacyCasePageSchema),
);
export const getMyPrivacyCase = cache((clubId: string, caseId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/privacy/my-cases/${requireId(caseId)}`,
    MyPrivacyCaseSchema,
  ),
);
export const getMyPrivacyMessages = cache((clubId: string, caseId: string, cursor: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/privacy/my-cases/${requireId(caseId)}/messages${pageOf(cursor)}`,
    PrivacyMessagePageSchema,
  ),
);

// Child safety in chat (P2.1 part B): the club's safeguarding officers, with a
// second factor (historyGet tells the page when one is needed).
export const getSafeguardingReports = cache(
  (clubId: string, status: "open" | "closed" | null, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "50" });
    if (status) query.set("status", status);
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return historyGet(
      `/api/v1/clubs/${requireId(clubId)}/safeguarding/reports?${query}`,
      ChatReportPageSchema,
    );
  },
);
export const getSafeguardingReport = cache((clubId: string, reportId: string) =>
  historyGet(
    `/api/v1/clubs/${requireId(clubId)}/safeguarding/reports/${requireId(reportId)}`,
    ChatReportDetailSchema,
  ),
);
/** The reported chat (each call is a logged read; only with a confirmed request). */
export const getSafeguardingMessages = cache(
  (clubId: string, reportId: string, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return historyGet(
      `/api/v1/clubs/${requireId(clubId)}/safeguarding/reports/${requireId(reportId)}/messages?${query}`,
      ChatReportMessagesSchema,
    );
  },
);
export const getSafeguardingMutes = cache((clubId: string) =>
  historyGet(`/api/v1/clubs/${requireId(clubId)}/safeguarding/mutes`, ChatMuteListSchema),
);
/** A ward's chats for their parent or legal guardian (who is in them, not what was said). */
export const getWardChats = cache((wardId: string) =>
  required(`/api/v1/me/wards/${requireId(wardId)}/chats?limit=100`, ChatPageSchema),
);

// The file archive (P2.2, ADR 0049): folders, files, "Mina dokument",
// notices' documents and the club's storage. Reading is the audience's; a
// list the viewer may not see is null where the page can do without it.
export const getClubFolders = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/folders?limit=200`, FolderPageSchema),
);
export const getGroupFolders = cache((clubId: string, groupId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/folders?limit=200`,
    FolderPageSchema,
    { nullOn: [402, 403, 404] },
  ),
);
export const getFolder = cache((clubId: string, folderId: string, cursor: string | null) => {
  const query = new URLSearchParams({ limit: "100" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(
    `/api/v1/clubs/${requireId(clubId)}/folders/${requireId(folderId)}?${query}`,
    FolderContentSchema,
  );
});
export const getDocument = cache((clubId: string, documentId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/documents/${requireId(documentId)}`,
    DocumentDetailSchema,
  ),
);
export const getMyDocuments = cache((cursor: string | null) => {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/me/documents?${query}`, MyDocumentPageSchema);
});
export const getStorage = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/storage`, StorageSchema),
);
/** A notice's documents, or null without the documents feature or access. */
export const getNoticeAttachments = cache((kind: "activities" | "events", noticeId: string) =>
  apiGet(`/api/v1/${kind}/${requireId(noticeId)}/attachments`, NoticeAttachmentListSchema, {
    nullOn: [402, 403, 404],
  }),
);
/** The viewer looked at the club's (no group) or a group's documents: nothing is new there now. */
export async function markDocumentsSeen(clubId: string, groupId: string | null): Promise<void> {
  const session = await requireSession();
  if (session.record.viewingAs) return;
  await apiFetch(`/api/v1/clubs/${requireId(clubId)}/documents/seen`, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(groupId ? { groupId } : {}),
  }).catch(() => null);
}

// Announcements (P2.3, ADR 0053).
/** "Anslagstavlan": pinned, then the newest of the viewer's clubs and groups. */
// Governing documents, meetings and tasks (P2.4).
export const getDocumentSeries = cache((clubId: string, groupId: string | null) => {
  const query = new URLSearchParams({ limit: "100" });
  if (groupId && isUuid(groupId)) query.set("groupId", groupId);
  return required(
    `/api/v1/clubs/${requireId(clubId)}/document-series?${query}`,
    DocumentSeriesPageSchema,
  );
});
export const getGoverningDocument = cache((clubId: string, documentId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/governing-documents/${requireId(documentId)}`,
    GoverningDocumentSchema,
  ),
);
export const getGoverningVersion = cache((clubId: string, documentId: string, versionId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/governing-documents/${requireId(documentId)}/versions/${requireId(versionId)}`,
    GoverningVersionTextSchema,
  ),
);
export const getAgendaTemplates = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/agenda-templates`, AgendaTemplateListSchema, {
    nullOn: [403, 404],
  }),
);
/** A meeting's agenda, or null when the caller does not read the meeting. */
export const getAgenda = cache((kind: "activities" | "events", meetingId: string) =>
  apiGet(`/api/v1/${kind}/${requireId(meetingId)}/agenda`, AgendaSchema, { nullOn: [403, 404] }),
);
export const getMyTasks = cache((status: "open" | "closed", cursor: string | null) => {
  const query = new URLSearchParams({ status, limit: "50" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/me/tasks?${query}`, MyTaskPageSchema);
});
export const getMySignatureRequests = cache(() =>
  required("/api/v1/me/signature-requests", MySignatureRequestListSchema),
);
/** The club's adult members to pick signers from, or null without access to the register. */
export const getAdultMembersIfAllowed = cache((clubId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/members?limit=200&bornTo=${new Date().getUTCFullYear() - 18}`,
    RegisterPageSchema,
    { nullOn: [403] },
  ),
);

export const getMyAnnouncements = cache((cursor: string | null) => {
  const query = new URLSearchParams({ limit: "20" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/me/announcements?${query}`, AnnouncementBoardSchema);
});
/** A group's board, or null without a relationship with its club. */
export const getGroupAnnouncements = cache(
  (clubId: string, groupId: string, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "20" });
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return apiGet(
      `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/announcements?${query}`,
      AnnouncementBoardSchema,
      { nullOn: [403, 404] },
    );
  },
);
export const getAnnouncement = cache((clubId: string, announcementId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/announcements/${requireId(announcementId)}`,
    AnnouncementDetailSchema,
  ),
);
/** The club's archive (groupId null) or a group's, for their senders. */
export const getAnnouncementArchive = cache(
  (clubId: string, groupId: string | null, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "30" });
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    const path = groupId
      ? `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/announcements/archive`
      : `/api/v1/clubs/${requireId(clubId)}/announcements`;
    return required(`${path}?${query}`, AnnouncementArchiveSchema);
  },
);
export const getAnnouncementRecipients = cache((clubId: string, announcementId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/announcements/${requireId(announcementId)}/recipients`,
    AnnouncementRecipientsSchema,
    { nullOn: [403, 404] },
  ),
);
/** The composer's counts for an audience (null when they cannot be had). */
export async function previewAnnouncement(
  clubId: string,
  groupId: string | null,
  audience: unknown[],
): Promise<AnnouncementPreview | null> {
  const session = await requireSession();
  const path = groupId
    ? `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/announcements/preview`
    : `/api/v1/clubs/${requireId(clubId)}/announcements/preview`;
  const res = await apiFetch(path, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ audience }),
  }).catch(() => null);
  if (!res?.ok) return null;
  const parsed = AnnouncementPreviewSchema.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
/** The viewer read a message from the operators (not while viewing as a ward). */
export async function markPlatformMessageRead(messageId: string): Promise<void> {
  const session = await requireSession();
  if (session.record.viewingAs) return;
  await apiFetch(`/api/v1/me/platform-messages/${requireId(messageId)}/read`, session.record, {
    method: "POST",
  }).catch(() => null);
}
/** The viewer read an announcement (not while viewing as a ward). */
export async function markAnnouncementRead(clubId: string, announcementId: string): Promise<void> {
  const session = await requireSession();
  if (session.record.viewingAs) return;
  await apiFetch(
    `/api/v1/clubs/${requireId(clubId)}/announcements/${requireId(announcementId)}/read`,
    session.record,
    { method: "POST" },
  ).catch(() => null);
}

// Group administration (P1.10a).
/** Club members an owner or manager may add (or appoint as owner without `fn`). */
export const getGroupCandidates = cache((groupId: string, q: string, fn: string | null) => {
  const query = new URLSearchParams({ q });
  if (fn) query.set("function", fn);
  return required(
    `/api/v1/groups/${requireId(groupId)}/candidates?${query}`,
    GroupCandidateListSchema,
  );
});
export const getGroupArchivePreview = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/archive-preview`, GroupArchivePreviewSchema),
);
export const getGroupSeasons = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/seasons`, GroupSeasonListSchema),
);
export const getClubSeasons = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/seasons`, SeasonListSchema),
);

// Waiting lists (P1.10b).
export const getGroupWaitlist = cache((groupId: string, query: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/waitlist?${query}`, GroupWaitlistSchema),
);
export const getWaitlistSummary = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/waitlist/summary`, WaitlistSummarySchema),
);
export const getClubWaitlists = cache((clubId: string, cursor: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/waitlists${cursor ? `?cursor=${requireId(cursor)}` : ""}`,
    ClubWaitlistsSchema,
  ),
);
export const getOpenGroups = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/open-groups`, OpenGroupsSchema),
);

// --- Billing (P1.13; BILLING_ENABLED only) --------------------------------------------------

/** The club's entitlements and access state (banners); null when unreadable. */
/** The guide for new clubs (ADR 0087); null for those who do not run the club. */
export const getClubSetup = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/setup`, ClubSetupSchema, { nullOn: [403, 404] }),
);
export const getEntitlements = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/entitlements`, EntitlementsResponseSchema, {
    nullOn: [403, 404],
  }),
);
export const getSubscription = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/subscription`, SubscriptionResponseSchema),
);
export const getClubPlans = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/billing/plans`, ClubPlansSchema),
);
export const getBillingAccount = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/billing/account`, BillingAccountResponseSchema),
);
export const getInvoices = cache((clubId: string, cursor: string | null) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/invoices${cursor && isUuid(cursor) ? `?cursor=${cursor}` : ""}`,
    InvoicePageSchema,
    { nullOn: [403] },
  ),
);
export const getInvoice = cache((clubId: string, invoiceId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/invoices/${requireId(invoiceId)}`,
    InvoiceDetailSchema,
  ),
);
/** Operators (P1.13): null when the person is not an operator acting as one. */
export const getOpsSubscriptions = cache((query: string) =>
  apiGet(`/api/v1/billing/subscriptions?${query}`, OperatorSubscriptionPageSchema, {
    nullOn: [403],
  }),
);
export const getOpsInvoices = cache((query: string) =>
  required(`/api/v1/billing/invoices?${query}`, InvoicePageSchema),
);
export const getOpsPayments = cache((query: string) =>
  required(`/api/v1/billing/payments?${query}`, PaymentPageSchema),
);
/** The active club types (choosing one when creating a club, P1.15 B). */
export const getClubTypes = cache(() => required("/api/v1/club-types", ClubTypeListSchema));
/** Every club type (operators with a second factor); null for everyone else. */
export const getOpsClubTypes = cache(() =>
  apiGet("/api/v1/ops/club-types", ClubTypeListSchema, { nullOn: [403] }),
);
export const getOpsClubType = cache((clubTypeId: string) =>
  required(`/api/v1/ops/club-types/${requireId(clubTypeId)}`, ClubTypeSchema),
);
export const getOpsPlans = cache(() => required("/api/v1/billing/plans", PlanListSchema));

// --- Car pools and expense claims (P2.5) ----------------------------------------------

/** An activity's car pool (everyone who sees the activity). */
/**
 * The car pools of a page's activities, per club (P2.7c): one request per
 * club, by activity ID. Activities without the viewer's family are left out.
 */
export async function getCarpoolSummaries(
  items: readonly { activityId: string; clubId: string }[],
): Promise<Map<string, CarpoolSummary>> {
  const byClub = new Map<string, string[]>();
  for (const i of items) byClub.set(i.clubId, [...(byClub.get(i.clubId) ?? []), i.activityId]);
  const pages = await Promise.all(
    [...byClub].map(([clubId, ids]) =>
      apiGet(
        `/api/v1/clubs/${requireId(clubId)}/carpool-summaries?activityIds=${ids
          .filter(isUuid)
          .slice(0, 60)
          .join(",")}`,
        CarpoolSummariesSchema,
      ).catch(() => null),
    ),
  );
  return new Map(pages.flatMap((p) => p?.items ?? []).map((s) => [s.activityId, s]));
}

export const getCarpool = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}/carpool`, CarpoolSchema),
);
export const getMyCarpools = cache(() => required("/api/v1/me/carpools", MyCarpoolListSchema));
// Clothing sizes and jersey numbers (P2.11).
export const getMySizes = cache(() => required("/api/v1/me/sizes", MySizesSchema));
export const getGroupSizes = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/sizes?limit=500`, SizesListSchema, {
    nullOn: [403],
  }),
);
export const getClubSizes = cache(
  (clubId: string, groupId: string | null, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "200" });
    if (groupId) query.set("groupId", requireId(groupId));
    if (cursor) query.set("cursor", requireId(cursor));
    return apiGet(`/api/v1/clubs/${requireId(clubId)}/sizes?${query}`, SizesListSchema, {
      nullOn: [403],
    });
  },
);
// Dietary choices and allergies (P3.4): mine; a group's or a food-serving event's list.
export const getMyDietary = cache(() => required("/api/v1/me/dietary", MyDietarySchema));
// Payments (P3.6): mine and my wards', one request with its receipt, the
// club's payments for its treasurers and an event's paid column.
export const getMyPayments = cache((cursor: string | null) =>
  required(
    `/api/v1/me/payments?limit=50${cursor ? `&cursor=${requireId(cursor)}` : ""}`,
    MyPaymentsSchema,
  ),
);
export const getPaymentRequest = cache((clubId: string, requestId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/payment-requests/${requireId(requestId)}`,
    PaymentRequestSchema,
  ),
);
export const getClubPayments = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/payments?${query}`, ClubPaymentPageSchema),
);
export const getClubPayment = cache((clubId: string, paymentId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/payments/${requireId(paymentId)}`,
    ClubPaymentSchema,
  ),
);
/** The paid column of an event's organisers; null without the right or the entitlement. */
export const getEventPayments = cache((clubId: string, eventId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/events/${requireId(eventId)}/payments`,
    EventPaymentsSchema,
    { nullOn: [402, 403] },
  ),
);
// Member fees (P3.7): mine and my wards' invoices, one invoice, a child's
// payer; the treasurer's settings, plans, exemptions, runs, invoices and
// summary; a leader's paid-or-not list (null when the club has it off).
export const getMyFees = cache((cursor: string | null) =>
  required(`/api/v1/me/fees?limit=50${cursor ? `&cursor=${requireId(cursor)}` : ""}`, MyFeesSchema),
);
export const getFeeInvoice = cache((clubId: string, invoiceId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/fee-invoices/${requireId(invoiceId)}`,
    FeeInvoiceSchema,
  ),
);
/** Who pays a child's fees in a club; null when the club does not invoice or one may not see it. */
export const getFeePayer = cache((personId: string, clubId: string) =>
  apiGet(
    `/api/v1/people/${requireId(personId)}/fee-payer?clubId=${requireId(clubId)}`,
    FeePayerSchema,
    { nullOn: [402, 403, 404] },
  ),
);
export const getFeeSettings = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/fee-settings`, FeeSettingsSchema),
);
export const getFeePlans = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/fee-plans`, FeePlanListSchema),
);
export const getFeeExemptions = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/fee-exemptions?${query}`, FeeExemptionListSchema),
);
export const getFeeRuns = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/invoice-runs?limit=50`, FeeInvoiceRunListSchema),
);
/** Runs being worked out, waiting to be sent or being sent (P3.10). */
export const getOpenFeeRuns = cache((clubId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/invoice-runs?state=open&limit=50`,
    FeeInvoiceRunListSchema,
  ),
);
export const getFeeRun = cache((clubId: string, runId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/invoice-runs/${requireId(runId)}`,
    FeeInvoiceRunSchema,
  ),
);
export const getFeeRunDrafts = cache(
  (clubId: string, runId: string, kind: "invoices" | "without_payer", cursor: string | null) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/invoice-runs/${requireId(runId)}/drafts?kind=${kind}&limit=50${
        cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""
      }`,
      FeeRunDraftPageSchema,
    ),
);
export const getClubFeeInvoices = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/fee-invoices?${query}`, FeeInvoicePageSchema),
);
/** What the club owes its payers (P3.9): the kept credits with something left. */
export const getFeeCredits = cache((clubId: string, cursor: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/fee-credits?limit=50${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    FeeCreditPageSchema,
  ),
);
export const getFeeSummary = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/fees/summary`, FeeSummarySchema),
);
/** A POST that writes nothing (a preview): the parsed answer, or the API's error code. */
async function previewPost<S extends z.ZodType>(
  path: string,
  body: unknown,
  schema: S,
  method: "POST" | "PUT" = "POST",
): Promise<{ ok: true; value: z.infer<S> } | { ok: false; code: string }> {
  const session = await requireSession();
  const res = await apiFetch(path, session.record, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    onBehalfOf: session.record.viewingAs ?? null,
  });
  if (res.ok) return { ok: true, value: schema.parse(await res.json()) };
  if (res.status === 401) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  if (res.status === 404) notFound();
  const problem = (await res.json().catch(() => null)) as {
    detail?: unknown;
    type?: string;
  } | null;
  // Only a second factor is missing (P3.9: previewing a payout): say how.
  if (res.status === 403) {
    if (problem?.type?.endsWith("#mfa-required")) return { ok: false, code: "mfa_required" };
    forbidden();
  }
  const code =
    typeof problem?.detail === "string" && /^[a-z_]+$/.test(problem.detail)
      ? problem.detail
      : "invalid_input";
  return { ok: false, code };
}
// Automations (P3.18, ADR 0066): the catalogue and its triggers, the club's
// applets and installed automations with their runs, a preview with
// unsaved values, a member's message and the operators' review queue.
export const getAutomationTriggers = cache(() =>
  required("/api/v1/automations/triggers", AutomationTriggerListSchema),
);
export const getAppletCatalogue = cache((cursor: string | null) =>
  required(
    `/api/v1/applets?limit=100${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    AppletPageSchema,
  ),
);
export const getClubApplets = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/applets`, AppletListSchema),
);
export const getClubApplet = cache((clubId: string, appletId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/applets/${requireId(appletId)}`, AppletSchema),
);
export const getAutomations = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/automations`, AutomationInstallationListSchema),
);
export const getAutomation = cache((clubId: string, automationId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/automations/${requireId(automationId)}`,
    AutomationInstallationSchema,
  ),
);
export const getAutomationRuns = cache(
  (clubId: string, automationId: string, cursor: string | null) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/automations/${requireId(automationId)}/runs?limit=50${
        cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""
      }`,
      AutomationRunPageSchema,
    ),
);
// One group's automations (P3.10), for those who lead it.
export const getGroupApplets = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/applets`, GroupAppletListSchema),
);
export const getGroupAutomations = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/automations`, AutomationInstallationListSchema),
);
export const getGroupAutomation = cache((groupId: string, automationId: string) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/automations/${requireId(automationId)}`,
    AutomationInstallationSchema,
  ),
);
export const getGroupAutomationRuns = cache(
  (groupId: string, automationId: string, cursor: string | null) =>
    required(
      `/api/v1/groups/${requireId(groupId)}/automations/${requireId(automationId)}/runs?limit=50${
        cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""
      }`,
      AutomationRunPageSchema,
    ),
);
export const getAutomationMessage = cache((clubId: string, messageId: string, locale: string) =>
  required(
    `/api/v1/me/automation-messages/${requireId(clubId)}/${requireId(messageId)}?locale=${encodeURIComponent(locale)}`,
    AutomationMessageSchema,
  ),
);
export const getMyPlatformMessage = cache((messageId: string, locale: string) =>
  required(
    `/api/v1/me/platform-messages/${requireId(messageId)}?locale=${encodeURIComponent(locale)}`,
    MyPlatformMessageSchema,
  ),
);
export const getAppletReviews = cache(() =>
  apiGet("/api/v1/ops/applet-reviews", AppletListSchema, { nullOn: [403, 404] }),
);
export const getAppletReview = cache((appletId: string) =>
  required(`/api/v1/ops/applet-reviews/${requireId(appletId)}`, AppletSchema),
);

// Watches (P3.19): the club's sources and watches, the inbox (keyset) and its
// unread count; the operators' source list (null for everyone else).
export const getWatchSources = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/watch-sources`, WatchSourceListSchema),
);
export const getWatches = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/watches`, WatchListSchema),
);
/** The club's watches for the automation editor and fields: none when the caller may not read them. */
export const getWatchesIfAllowed = cache(async (clubId: string) => {
  const list = await apiGet(`/api/v1/clubs/${requireId(clubId)}/watches`, WatchListSchema, {
    nullOn: [403],
  });
  return list?.items ?? [];
});
export const getWatchItems = cache(
  (clubId: string, state: string, source: string | null, cursor: string | null) => {
    const params = new URLSearchParams({ limit: "30", state });
    if (source && isUuid(source)) params.set("source", source);
    if (cursor && isUuid(cursor)) params.set("cursor", cursor);
    return required(
      `/api/v1/clubs/${requireId(clubId)}/watches/items?${params.toString()}`,
      WatchItemPageSchema,
    );
  },
);
/** The badge on the administration's entry: null when the caller may not read or the API cannot say. */
export const getWatchUnreadCount = cache(async (clubId: string): Promise<number | null> => {
  try {
    const result = await apiGet(
      `/api/v1/clubs/${requireId(clubId)}/watches/items/unread-count`,
      WatchUnreadCountSchema,
      { nullOn: [403, 404] },
    );
    return result?.count ?? null;
  } catch {
    return null;
  }
});
export const getSuspiciousNetworks = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/suspicious-networks?limit=50${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    SuspiciousNetworkPageSchema,
    { nullOn: [403, 404] },
  ),
);

/** The hosting organisation as its operators' page edits it; null when not allowed. */
export const getOpsHosting = cache(() =>
  apiGet("/api/v1/ops/hosting", OpsHostingOrganizationSchema, { nullOn: [403, 404] }),
);
export const getOpsWatchSources = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/watch-sources?limit=50${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    OpsWatchSourcePageSchema,
    { nullOn: [403, 404] },
  ),
);
/** The automation's steps rendered for a person in a language (nothing is sent). */
export function getAutomationPreview(
  clubId: string,
  automationId: string,
  input: { locale: string; parameters?: Record<string, unknown> },
) {
  return previewPost(
    `/api/v1/clubs/${requireId(clubId)}/automations/${requireId(automationId)}/preview`,
    input,
    AutomationPreviewSchema,
  );
}
/** Which overdue invoices are due a reminder now (nothing is sent). */
export function getReminderPreview(clubId: string) {
  return previewPost(
    `/api/v1/clubs/${requireId(clubId)}/invoice-reminders`,
    { send: false },
    FeeReminderRunSchema,
  );
}
export const getGroupFees = cache((clubId: string, groupId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/fees`, GroupFeesSchema, {
    nullOn: [402, 403, 404],
  }),
);
export const getGroupDietary = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/dietary?limit=500`, DietaryListSchema, {
    nullOn: [403],
  }),
);
export const getEventDietary = cache((eventId: string) =>
  apiGet(`/api/v1/events/${requireId(eventId)}/dietary?limit=500`, DietaryListSchema, {
    nullOn: [403, 409],
  }),
);
// Background checks (P2.8): the club's follow-up and requirements, and one's own.
export const getBackgroundCheckOverview = cache(
  (clubId: string, status: string | null, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "100" });
    if (status && ["missing", "expiring", "valid", "to_delete"].includes(status)) {
      query.set("status", status);
    }
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    return required(
      `/api/v1/clubs/${requireId(clubId)}/background-checks/overview?${query}`,
      BackgroundCheckOverviewSchema,
    );
  },
);
export const getBackgroundCheckRequirements = cache((clubId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/background-checks/requirements`,
    BackgroundCheckRequirementsSchema,
  ),
);
export const getMyBackgroundChecks = cache((clubId: string) =>
  apiGet(`/api/v1/me/background-checks?clubId=${requireId(clubId)}`, MyBackgroundChecksSchema),
);
/** My car-pool defaults (P2.7f): what "Skapa samåkning" offers. */
export const getMyCarpoolSettings = cache(() =>
  required("/api/v1/me/carpool-settings", MyCarpoolSettingsSchema),
);
/** The group's car-pool statistics for a period, or null without access. */
export const getCarpoolStats = cache((clubId: string, groupId: string, from: string, to: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/carpool-stats?from=${from}&to=${to}`,
    CarpoolStatsSchema,
    { nullOn: [403, 404] },
  ),
);
/** The caller's self-booking age setting for a ward, or null without the right to act for them. */
export const getCarpoolAge = cache((personId: string) =>
  apiGet(`/api/v1/me/wards/${requireId(personId)}/carpool-age`, CarpoolAgeSchema, {
    nullOn: [404],
  }),
);
// Volunteer duties (P2.6): the catalogue and settings for those who plan
// shifts, a group's shifts and quotas for its planners, an activity's shifts
// and the family's duties in a club.
export const getDutyTypes = cache((clubId: string, archived = false) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/duty-types?archived=${archived}`, DutyTypeListSchema, {
    nullOn: [403],
  }),
);
export const getDutySettings = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/duty-settings`, DutySettingsSchema, {
    nullOn: [403],
  }),
);
export const getGroupDutyShifts = cache(
  (clubId: string, groupId: string, from: string, to: string) =>
    apiGet(
      `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/duty-shifts?from=${from}&to=${to}`,
      DutyShiftListSchema,
      { nullOn: [403] },
    ),
);
export const getGroupDutiesToMark = cache((clubId: string, groupId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/duty-shifts-to-mark`,
    DutyShiftListSchema,
  ),
);
export const getGroupDutySettings = cache((clubId: string, groupId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/duty-settings`,
    GroupDutySettingsSchema,
  ),
);
export const getDutyQuota = cache((clubId: string, groupId: string, seasonId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/duty-quotas?seasonId=${requireId(seasonId)}`,
    DutyQuotaSchema,
    { nullOn: [400, 403] },
  ),
);
export const getActivityDutyShifts = cache((activityId: string) =>
  apiGet(`/api/v1/activities/${requireId(activityId)}/duty-shifts`, DutyShiftListSchema, {
    nullOn: [403, 404],
  }),
);
export const getMyDuties = cache((clubId: string) =>
  required(`/api/v1/me/duties?clubId=${requireId(clubId)}`, MyDutiesSchema),
);
/** The club's car-pool settings, or null without club.carpools.manage. */
export const getCarpoolSettings = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/carpool-settings`, CarpoolSettingsSchema, {
    nullOn: [403],
  }),
);
export const getMyExpenseClaims = cache((cursor: string | null) => {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor && isUuid(cursor)) query.set("cursor", cursor);
  return required(`/api/v1/me/expense-claims?${query}`, ExpenseClaimPageSchema);
});
/** The caller's drives in a club not yet claimed, or null without the finance feature. */
export const getClaimableDrives = cache((clubId: string) =>
  apiGet(`/api/v1/me/expense-claims/claimable?clubId=${requireId(clubId)}`, ClaimableDrivesSchema, {
    nullOn: [402, 404],
  }),
);
/** Claims to attest, or null for those who attest none (or without the finance feature). */
export const getExpenseClaimQueue = cache(
  (clubId: string, status: string, cursor: string | null, projectId: string | null) => {
    const query = new URLSearchParams({ status, limit: "50" });
    if (cursor && isUuid(cursor)) query.set("cursor", cursor);
    if (projectId) query.set("projectId", projectId);
    return apiGet(
      `/api/v1/clubs/${requireId(clubId)}/expense-claims?${query}`,
      ExpenseClaimPageSchema,
      {
        nullOn: [402, 403],
      },
    );
  },
);

// Paying claims and buying out duties (P3.9): my account for payouts, the
// club's payout batches with a preview and the payment list, a group's
// buy-outs, and the desk a voucher's entry belongs to.
/** My account for payouts in a club (masked), or null without the finance feature. */
export const getMyPayoutAccount = cache((clubId: string) =>
  apiGet(`/api/v1/me/payout-accounts/${requireId(clubId)}`, MyPayoutAccountSchema, {
    nullOn: [402, 403, 404],
  }),
);
export const getPayoutBatches = cache((clubId: string, cursor: string | null) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/payout-batches?limit=50${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    PayoutBatchPageSchema,
    { nullOn: [402] },
  ),
);
export const getPayoutBatch = cache((clubId: string, batchId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/payout-batches/${requireId(batchId)}`,
    PayoutBatchSchema,
  ),
);
/** What a batch would pay (nothing is written); needs a second factor, as paying does. */
export function previewPayoutBatch(clubId: string, input: PayoutBatchInput) {
  return previewPost(
    `/api/v1/clubs/${requireId(clubId)}/payout-batches`,
    { ...input, confirm: false },
    PayoutBatchPreviewSchema,
  );
}
/** The full accounts of a batch: each view is audited, so it is never cached or prefetched. */
export async function getPayoutPaymentList(
  clubId: string,
  batchId: string,
): Promise<{ ok: true; value: PayoutPaymentList } | { ok: false; code: string }> {
  const session = await requireSession();
  const res = await apiFetch(
    `/api/v1/clubs/${requireId(clubId)}/payout-batches/${requireId(batchId)}/payment-list`,
    session.record,
  );
  if (res.ok) return { ok: true, value: PayoutPaymentListSchema.parse(await res.json()) };
  if (res.status === 404) notFound();
  const code = problemCode(res.status, await res.json().catch(() => null));
  if (res.status === 403 && code === "failed") forbidden();
  return { ok: false, code };
}
export const getGroupDutyBuyouts = cache(
  (clubId: string, groupId: string, seasonId: string, cursor: string | null) =>
    apiGet(
      `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/duty-buyouts?seasonId=${requireId(seasonId)}&limit=50${
        cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""
      }`,
      DutyBuyoutPageSchema,
      { nullOn: [402, 403] },
    ),
);

// Programmes and templates (P2.9, ADR 0054).
export const getProgrammeTemplates = cache((clubId: string, groupId: string | null) => {
  const query = new URLSearchParams({ limit: "100" });
  if (groupId && isUuid(groupId)) query.set("groupId", groupId);
  return apiGet(
    `/api/v1/clubs/${requireId(clubId)}/programme-templates?${query}`,
    ProgrammeTemplateListSchema,
    { nullOn: [403] },
  );
});
export const getProgrammeTemplate = cache((clubId: string, templateId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/programme-templates/${requireId(templateId)}`,
    ProgrammeTemplateSchema,
  ),
);
export const getClubProgrammes = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/programmes?limit=100`, ProgrammeListSchema, {
    nullOn: [403],
  }),
);
export const getGroupProgrammes = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/programmes?limit=100`, ProgrammeListSchema),
);
export const getProgramme = cache((clubId: string, programmeId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/programmes/${requireId(programmeId)}`,
    ProgrammeDetailSchema,
  ),
);
export const getProgrammeTimeline = cache((clubId: string, programmeId: string, day: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/programmes/${requireId(programmeId)}/timeline?day=${encodeURIComponent(day)}`,
    ProgrammeTimelineSchema,
  ),
);
export const getMyProgrammes = cache((clubId: string) =>
  required(`/api/v1/me/programmes?clubId=${requireId(clubId)}`, MyProgrammesSchema),
);
/**
 * Laying out without writing (the preview): a template on a first day, or a
 * programme copied; null with the problem's detail code when refused.
 */
export async function previewProgramme(
  clubId: string,
  from: { templateId: string } | { programmeId: string },
  body: Record<string, unknown>,
): Promise<{ preview: ProgrammePreview | null; error: string | null }> {
  const session = await requireSession();
  const path =
    "templateId" in from
      ? `/api/v1/clubs/${requireId(clubId)}/programme-templates/${requireId(from.templateId)}/preview`
      : `/api/v1/clubs/${requireId(clubId)}/programmes/${requireId(from.programmeId)}/copy/preview`;
  const res = await apiFetch(path, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) return { preview: null, error: "failed" };
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = (json as { detail?: unknown } | null)?.detail;
    return { preview: null, error: typeof detail === "string" ? detail : "failed" };
  }
  const parsed = ProgrammePreviewSchema.safeParse(json);
  return parsed.success
    ? { preview: parsed.data, error: null }
    : { preview: null, error: "failed" };
}

// Team cash desks (P3.8): the treasurer's overview and categories, a
// group's desk with its entries, contributions and reconciliations, the
// families' summary. Without the finance feature (402) or a desk (404 on a
// group's desk) the pages say so.
export const getCashDeskOverview = cache(
  (clubId: string, from: string | null, to: string | null, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "50" });
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    if (cursor) query.set("cursor", cursor);
    return apiGet(
      `/api/v1/clubs/${requireId(clubId)}/cash-desks?${query}`,
      CashDeskOverviewSchema,
      {
        nullOn: [402],
      },
    );
  },
);
/** The club's budgets, latest first (P3.10); null: not in the club's plan. */
export const getBudgets = cache((clubId: string, cursor: string | null) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/budgets?limit=20${cursor && isUuid(cursor) ? `&cursor=${cursor}` : ""}`,
    BudgetPageSchema,
    { nullOn: [402] },
  ),
);
export const getBudgetSettings = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/budget-settings`, BudgetSettingsSchema),
);
export const getBudgetCategories = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/budget-categories`, BudgetCategoryListSchema, {
    nullOn: [402],
  }),
);
export const getBudgetVersions = cache((clubId: string, budgetId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/budgets/${requireId(budgetId)}/versions`,
    BudgetVersionListSchema,
  ),
);
/** A version as its editor shows it, with one unit's lines (`club`: the club itself). */
export const getBudgetSheet = cache((clubId: string, versionId: string, unit: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/budget-versions/${requireId(versionId)}/sheet${
      unit === "club" || (unit && isUuid(unit)) ? `?unit=${unit}` : ""
    }`,
    BudgetSheetSchema,
  ),
);
export const getBudgetFollowUp = cache(
  (clubId: string, versionId: string, scope: "groupId" | "costCentreId", unitId: string | null) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/budget-versions/${requireId(versionId)}/follow-up${
        unitId ? `?${scope}=${requireId(unitId)}` : ""
      }`,
      BudgetFollowUpSchema,
    ),
);
export const getBudgetPapers = cache((clubId: string, versionId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/budget-versions/${requireId(versionId)}/papers`,
    BudgetPaperListSchema,
  ),
);
/** A group's budget for its leaders; null: not in the club's plan. */
export const getGroupBudget = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/budget`, GroupBudgetSchema, { nullOn: [402] }),
);
export const getGroupBudgetLines = cache((groupId: string, versionId: string) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/budget-versions/${requireId(versionId)}/lines`,
    GroupBudgetLinesSchema,
  ),
);
export const getCashDeskCategories = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/cash-desk-categories`, CashDeskCategoryListSchema, {
    nullOn: [402],
  }),
);
export const getGroupCashDesk = cache(
  (clubId: string, groupId: string, from: string | null, to: string | null) => {
    const query = new URLSearchParams();
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    const q = query.toString();
    return apiGet(
      `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/cash-desk${q ? `?${q}` : ""}`,
      GroupCashDeskSchema,
      { nullOn: [402, 404] },
    );
  },
);
/** The families' view when the desk shares it; null otherwise (never an error page). */
export const getCashDeskSummary = cache((clubId: string, groupId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/groups/${requireId(groupId)}/cash-desk/summary`,
    CashDeskFamilySummarySchema,
    { nullOn: [402, 403, 404] },
  ),
);
export const getCashDeskEntries = cache((clubId: string, deskId: string, query: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/cash-desks/${requireId(deskId)}/entries?${query}`,
    CashDeskEntryPageSchema,
  ),
);
export const getCashDeskContributions = cache(
  (clubId: string, deskId: string, cursor: string | null) =>
    apiGet(
      `/api/v1/clubs/${requireId(clubId)}/cash-desks/${requireId(deskId)}/contributions?limit=20${cursor ? `&cursor=${cursor}` : ""}`,
      CashDeskContributionPageSchema,
    ),
);
export const getCashDeskContribution = cache(
  (clubId: string, deskId: string, contributionId: string) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/cash-desks/${requireId(deskId)}/contributions/${requireId(contributionId)}`,
      CashDeskContributionSchema,
    ),
);
export const getCashDeskReconciliations = cache((clubId: string, deskId: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/cash-desks/${requireId(deskId)}/reconciliations?limit=20`,
    CashDeskReconciliationPageSchema,
    { nullOn: [403] },
  ),
);
/** A contribution's preview (nothing written): who gets a request, who has nobody to pay. */
export function previewCashDeskContribution(
  clubId: string,
  deskId: string,
  body: Record<string, unknown>,
) {
  return previewPost(
    `/api/v1/clubs/${requireId(clubId)}/cash-desks/${requireId(deskId)}/contributions`,
    { ...body, confirm: false },
    CashDeskContributionPreviewSchema,
  );
}

// Match documentation (P3.22).
/** The match as the viewer's tools show it; null when they have none there. */
export const getMatch = cache((activityId: string) =>
  apiGet(`/api/v1/activities/${requireId(activityId)}/match`, MatchDocumentationSchema, {
    nullOn: [403, 404],
  }),
);
export const getMatchNotes = cache((activityId: string) =>
  required(`/api/v1/activities/${requireId(activityId)}/match/notes`, MatchNoteListSchema),
);
/** Minutes per player, least first; `query` is from, to and cursor. */
export const getPlayingTime = (groupId: string, query: URLSearchParams) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/playing-time?${query.toString()}`,
    PlayingTimeSummarySchema,
  );
/** The sports and formations; `archived` also those taken out of use. Null when one leads no team. */
// Activity profiles (P3.23, ADR 0073).
export const getActivityProfiles = cache((clubId: string, archived: boolean) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/activity-profiles?archived=${archived}`,
    ActivityProfileListSchema,
  ),
);
export const getGroupProfile = cache((groupId: string) =>
  required(`/api/v1/groups/${requireId(groupId)}/profile`, GroupProfileSchema),
);
/** The group's parts, or null for those who may not see its roster. */
export const getGroupParts = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/parts`, GroupPartsSchema, { nullOn: [403, 404] }),
);
/** The group's works and those above it, by title (a repertoire is read whole; at most 1000). */
export const getGroupWorks = cache(async (groupId: string): Promise<WorkList | null> => {
  const items: Work[] = [];
  let cursor: string | null = null;
  let canManage = false;
  for (let page = 0; page < 10; page++) {
    const found: WorkList | null = await apiGet(
      `/api/v1/groups/${requireId(groupId)}/works?limit=100${cursor ? `&cursor=${cursor}` : ""}`,
      WorkListSchema,
      { nullOn: [403, 404] },
    );
    if (!found) return null;
    items.push(...found.items);
    ({ nextCursor: cursor, canManage } = found);
    if (!cursor) break;
  }
  const byTitle = new Intl.Collator("sv");
  return {
    items: items.sort((a, b) => byTitle.compare(a.title, b.title)),
    nextCursor: cursor,
    canManage,
  };
});
export const getActivityWorks = cache((activityId: string) =>
  apiGet(`/api/v1/activities/${requireId(activityId)}/works`, ActivityWorksSchema, {
    nullOn: [403, 404],
  }),
);
export const getMatchFormats = cache((clubId: string, archived: boolean) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/match-formats?archived=${archived}`,
    MatchFormatListSchema,
    { nullOn: [403, 404] },
  ),
);

/** The forms a team plays (P3.24), and the club's words on a form's rules. */
export const getTeamForms = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/match-formats`, GroupMatchFormatsSchema, {
    nullOn: [403, 404],
  }),
);
export const getRuleNote = cache((clubId: string, format: string) =>
  apiGet(
    `/api/v1/clubs/${requireId(clubId)}/match-formats/${encodeURIComponent(format)}/rules`,
    MatchRuleNoteSchema,
    { nullOn: [403, 404] },
  ),
);

/** The club's badges (P3.23 part C); those who manage them see the archived ones too. */
export const getClubBadges = cache((clubId: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/badges`, BadgeListSchema),
);
/** The training library (P3.13); `query` is the filters and cursor. */
export const getTrainingItems = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/training-items?${query}`, TrainingItemListSchema),
);
/** What clubs share with each other (P3.13 part C). */
export const getSharedTrainingItems = cache((query: string) =>
  required(`/api/v1/shared-training-items?${query}`, SharedTrainingItemListSchema),
);
export const getSharedTrainingItem = cache((sharedItemId: string) =>
  required(`/api/v1/shared-training-items/${requireId(sharedItemId)}`, SharedTrainingItemSchema),
);
/** Reports of what clubs share (P3.13 part D): the operators' queue; null for everyone else. */
export const getSharedContentReports = cache((query: string) =>
  apiGet(`/api/v1/ops/shared-content-reports?${query}`, SharedContentReportListSchema, {
    nullOn: [403, 404],
  }),
);
export const getSharedContentReport = cache((reportId: string) =>
  required(`/api/v1/ops/shared-content-reports/${requireId(reportId)}`, SharedContentReportSchema),
);
/** An activity's training plan, whole; null: not for the viewer. */
export const getActivityTrainingPlans = cache((activityId: string) =>
  apiGet(
    `/api/v1/activities/${requireId(activityId)}/training-plans`,
    ActivityTrainingPlansSchema,
    { nullOn: [403, 404] },
  ),
);
export const getSeriesTrainingPlans = cache((seriesId: string) =>
  apiGet(
    `/api/v1/activity-series/${requireId(seriesId)}/training-plans`,
    SeriesTrainingPlansSchema,
    { nullOn: [403, 404] },
  ),
);
export const getTrainingItem = cache((clubId: string, itemId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/training-items/${requireId(itemId)}`,
    TrainingItemSchema,
  ),
);
/** Who in the group has which; null for those who do not give them. */
export const getGroupBadges = cache((groupId: string) =>
  apiGet(`/api/v1/groups/${requireId(groupId)}/badge-awards`, GroupBadgesSchema, {
    nullOn: [403, 404],
  }),
);
export const getPersonBadges = cache((personId: string, clubId: string) =>
  apiGet(
    `/api/v1/people/${requireId(personId)}/badges?clubId=${requireId(clubId)}`,
    PersonBadgesSchema,
    { nullOn: [403, 404] },
  ),
);

/** The club's places that can be booked (P3.15), with what the viewer may do; null when the feature is off. */
export const getBookingPlaces = cache((clubId: string) =>
  apiGet(`/api/v1/clubs/${requireId(clubId)}/booking-places`, BookingPlaceListSchema, {
    nullOn: [403],
  }),
);
export const getBookingCalendar = cache(
  (clubId: string, placeId: string, from: string, to: string) =>
    required(
      `/api/v1/clubs/${requireId(clubId)}/booking-places/${requireId(placeId)}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      BookingCalendarSchema,
    ),
);
export const getBookingSetup = cache((clubId: string, locationId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/locations/${requireId(locationId)}/booking-setup`,
    BookingSetupSchema,
  ),
);
export const getClubBookingRequests = cache((clubId: string, query: string) =>
  required(`/api/v1/clubs/${requireId(clubId)}/booking-requests${query}`, BookingRequestPageSchema),
);
export const getGroupBookingRequests = cache((groupId: string, query: string) =>
  required(
    `/api/v1/groups/${requireId(groupId)}/booking-requests${query}`,
    BookingRequestPageSchema,
  ),
);
export const getMyBookingRequests = cache((query: string) =>
  required(`/api/v1/me/booking-requests${query}`, BookingRequestPageSchema),
);
export const getBookingRequest = cache((requestId: string) =>
  required(`/api/v1/booking-requests/${requireId(requestId)}`, BookingRequestSchema),
);
/** Whether a time is free (nothing is written), or the code of why it cannot be asked for. */
export async function checkBooking(
  clubId: string,
  input: BookingCheckInput,
): Promise<{ check: BookingCheck } | { error: string }> {
  const session = await requireSession();
  const res = await apiFetch(`/api/v1/clubs/${requireId(clubId)}/booking-checks`, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (res.ok) return { check: BookingCheckSchema.parse(await res.json()) };
  const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  return {
    error:
      typeof body?.detail === "string" && /^[a-z_]+$/.test(body.detail)
        ? body.detail
        : "invalid_input",
  };
}

// --- The operator console (P3.26 part B) -----------------------------------------------
// Each needs a capability and a second factor; null for everyone else.

const page = (query: URLSearchParams) => (query.size > 0 ? `?${query.toString()}` : "");

export const getOpsOverview = cache(() =>
  apiGet("/api/v1/ops/overview", OpsOverviewSchema, { nullOn: [403] }),
);
export const getOpsClubs = cache((query: string) =>
  apiGet(`/api/v1/ops/clubs${page(new URLSearchParams(query))}`, OpsClubPageSchema, {
    nullOn: [403],
  }),
);
export const getOpsClub = cache((clubId: string) =>
  apiGet(`/api/v1/ops/clubs/${requireId(clubId)}`, OpsClubSchema, { nullOn: [403] }),
);
export const getOpsClubRequests = cache((status: string, cursor: string | null) =>
  apiGet(
    `/api/v1/ops/club-creation-requests${page(
      new URLSearchParams({ status, ...(cursor && isUuid(cursor) ? { cursor } : {}) }),
    )}`,
    ClubCreationRequestListSchema,
    { nullOn: [403] },
  ),
);
export const getOpsJobs = cache(() => apiGet("/api/v1/ops/jobs", OpsJobsSchema, { nullOn: [403] }));
export const getOpsApplets = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/applets${page(new URLSearchParams(cursor && isUuid(cursor) ? { cursor } : {}))}`,
    OpsAppletsSchema,
    { nullOn: [403] },
  ),
);
export const getOpsBackups = cache(() =>
  apiGet("/api/v1/ops/backup-status", BackupStatusResponseSchema, { nullOn: [403] }),
);
export const getOpsDatabaseReport = cache((days: number) =>
  apiGet(`/api/v1/ops/database-report?days=${days}`, OpsDatabaseReportSchema, { nullOn: [403] }),
);
// Messages to the clubs (part C).
export const getOpsMessages = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/platform-messages${page(
      new URLSearchParams(cursor && isUuid(cursor) ? { cursor } : {}),
    )}`,
    PlatformMessagePageSchema,
    { nullOn: [403] },
  ),
);
export const getOpsMessage = cache((messageId: string) =>
  apiGet(`/api/v1/ops/platform-messages/${requireId(messageId)}`, PlatformMessageSchema, {
    nullOn: [403],
  }),
);
export const getOpsMessageUnconfirmed = cache((messageId: string, cursor: string | null) =>
  apiGet(
    `/api/v1/ops/platform-messages/${requireId(messageId)}/unconfirmed${page(
      new URLSearchParams(cursor && isUuid(cursor) ? { cursor } : {}),
    )}`,
    UnconfirmedClubsSchema,
    { nullOn: [403] },
  ),
);
// Support cases and suspensions (part D).
const cursorOf = (cursor: string | null): Record<string, string> =>
  cursor && isUuid(cursor) ? { cursor } : {};
export const getSupportCases = cache((clubId: string, cursor: string | null) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/support-cases${page(new URLSearchParams(cursorOf(cursor)))}`,
    SupportCasePageSchema,
  ),
);
export const getSupportCase = cache((clubId: string, caseId: string) =>
  required(
    `/api/v1/clubs/${requireId(clubId)}/support-cases/${requireId(caseId)}`,
    SupportCaseSchema,
  ),
);
export const getOpsSupportCases = cache((closed: boolean, cursor: string | null) =>
  apiGet(
    `/api/v1/ops/support/cases${page(
      new URLSearchParams({ ...(closed ? { closed: "1" } : {}), ...cursorOf(cursor) }),
    )}`,
    OpsSupportCasePageSchema,
    { nullOn: [403] },
  ),
);
export const getOpsSupportCase = cache((caseId: string) =>
  apiGet(`/api/v1/ops/support/cases/${requireId(caseId)}`, OpsSupportCaseSchema, {
    nullOn: [403],
  }),
);
/** Opens one part of a club with the access it gave: written in its log each time. Null: no access. */
export async function openSupportView(caseId: string, view: SupportView, cursor: string | null) {
  const path = `/api/v1/ops/support/cases/${requireId(caseId)}/access/${view}${page(
    new URLSearchParams(cursorOf(cursor)),
  )}`;
  const none = { nullOn: [403] };
  switch (view) {
    case "settings": {
      const data = await apiGet(path, SupportSettingsViewSchema, none);
      return data && { view, data };
    }
    case "groups": {
      const data = await apiGet(path, SupportGroupsViewSchema, none);
      return data && { view, data };
    }
    case "roles": {
      const data = await apiGet(path, SupportRolesViewSchema, none);
      return data && { view, data };
    }
    case "members": {
      const data = await apiGet(path, SupportMembersViewSchema, none);
      return data && { view, data };
    }
  }
}
export const getOpsSuspensions = cache(() =>
  apiGet("/api/v1/ops/administrator-suspensions", OpsSuspensionListSchema, { nullOn: [403] }),
);
export const findOpsMessageClubs = cache((q: string) =>
  apiGet(
    `/api/v1/ops/platform-message-clubs${page(new URLSearchParams({ q: q.slice(0, 80) }))}`,
    OpsMessageClubListSchema,
    { nullOn: [403] },
  ),
);
export const getOpsOperators = cache(() =>
  apiGet("/api/v1/ops/operators", OperatorListSchema, { nullOn: [403] }),
);
export const getOpsTestUsers = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/test-users${page(new URLSearchParams(cursor && isUuid(cursor) ? { cursor } : {}))}`,
    TestServerUserPageSchema,
    { nullOn: [403] },
  ),
);
export const getOpsOperatorActions = cache((cursor: string | null) =>
  apiGet(
    `/api/v1/ops/operator-actions${page(
      new URLSearchParams(cursor && isUuid(cursor) ? { cursor } : {}),
    )}`,
    OperatorActionPageSchema,
    { nullOn: [403] },
  ),
);
