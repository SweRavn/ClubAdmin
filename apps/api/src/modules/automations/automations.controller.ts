// SPDX-License-Identifier: AGPL-3.0-only
// Automations and applets (P3.18, ADR 0066): the trigger catalogue and the
// applet catalogue for everyone signed in; a club's own applets,
// installations, preview, test and run log for those holding
// club.automations.manage; the review queue for operators
// (ops.applets.review); a message's page for its recipients. People are
// shown through the presenter; messages fill in a name for the reader only.

import { localeOf } from "@laganda/i18n";
import { pickText, renderTemplate, variableValues } from "@laganda/server-kit/automations";
import {
  type Applet,
  type AppletList,
  AppletListSchema,
  type AppletManifest,
  AppletManifestSchema,
  type AppletPage,
  AppletPageSchema,
  AppletParamsSchema,
  type AppletReviewDecision,
  AppletReviewDecisionSchema,
  AppletSchema,
  type AppletSummary,
  AppletVersionParamsSchema,
  type ApproveAppletInput,
  ApproveAppletSchema,
  AUTOMATION_LOCALES,
  AUTOMATION_REASONS,
  AUTOMATION_TRIGGERS,
  type AutomationInstallation,
  type AutomationInstallationList,
  AutomationInstallationListSchema,
  AutomationInstallationSchema,
  type AutomationMessage,
  AutomationMessageParamsSchema,
  AutomationMessageSchema,
  AutomationParamsSchema,
  type AutomationPreview,
  type AutomationPreviewRequest,
  AutomationPreviewRequestSchema,
  AutomationPreviewSchema,
  type AutomationReason,
  type AutomationRun,
  type AutomationRunPage,
  AutomationRunPageSchema,
  AutomationRunParamsSchema,
  type AutomationTestResult,
  AutomationTestResultSchema,
  automationTrigger,
  type AutomationTriggerList,
  AutomationTriggerListSchema,
  ClubAppletParamsSchema,
  ClubParamsSchema,
  type CreateAppletInput,
  CreateAppletSchema,
  type GroupAppletList,
  GroupAppletListSchema,
  GroupAutomationParamsSchema,
  GroupAutomationRunParamsSchema,
  GroupParamsSchema,
  type ImportAppletInput,
  ImportAppletSchema,
  type InstallAutomationInput,
  InstallAutomationSchema,
  type InstallGroupAutomationInput,
  InstallGroupAutomationSchema,
  PageQuerySchema,
  type PersonSummary,
  type UpdateAutomationInput,
  UpdateAutomationSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  AuthorizationService,
  CurrentAuthorization,
  operatorActor,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import {
  type AppletRow,
  AutomationsService,
  type GroupScope,
  type Holds,
  type InstallationRow,
  parsedManifest,
  type RunRow,
} from "./automations.service.ts";
import { clubHolds, groupScopeOf } from "./automations.steps.ts";
import { personVariables } from "./presenters/person-variables.presenter.ts";

const TAGS = ["automations"];
const iso = (d: Date) => d.toISOString();
const PageQuery = PageQuerySchema;
const MessageQuerySchema = z.object({ locale: z.enum(AUTOMATION_LOCALES).optional() });
type People = Map<string, PersonSummary>;

const reason = (code: string | null): AutomationReason | null =>
  code && (AUTOMATION_REASONS as readonly string[]).includes(code)
    ? (code as AutomationReason)
    : code
      ? "error"
      : null;

function toSummary(row: AppletRow): AppletSummary {
  const manifest = parsedManifest(row.manifest);
  return {
    id: row.id,
    key: row.key,
    publisher:
      row.publisherClubId && row.publisherName
        ? { clubId: row.publisherClubId, name: row.publisherName }
        : row.publisherClubId
          ? { clubId: row.publisherClubId, name: "" }
          : null,
    status: row.status,
    latestVersion: row.version,
    name: manifest.name,
    description: manifest.description,
    trigger: row.triggerKey,
    needsReview: row.needsReview,
  };
}

@Controller()
export class AutomationsController {
  private readonly automations: AutomationsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly authorization: AuthorizationService;

  constructor(
    automations: AutomationsService,
    people: PeopleService,
    presenter: PersonPresenter,
    authorization: AuthorizationService,
  ) {
    this.automations = automations;
    this.people = people;
    this.presenter = presenter;
    this.authorization = authorization;
  }

  private holds(authz: RequestAuthorization, clubId: string): Holds {
    return clubHolds(authz.actor, clubId);
  }

  /** What the caller holds in a group of the club (P3.10), or null for none; not_found outside it. */
  private async scopeOf(
    authz: RequestAuthorization,
    clubId: string,
    groupId: string | null | undefined,
  ): Promise<GroupScope | null> {
    if (!groupId) return null;
    const [ref] = await this.authorization.groupRefs(authz, clubId, [groupId]);
    if (!ref) throw new DomainError("not_found");
    return groupScopeOf(authz.actor, groupId, ref);
  }

  // --- Catalogues --------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "automations/triggers",
    summary: "The trigger catalogue: categories, subjects, variables and filters",
    tags: TAGS,
    access: { authenticated: true },
    response: AutomationTriggerListSchema,
  })
  triggers(): AutomationTriggerList {
    return {
      items: AUTOMATION_TRIGGERS.map((t) => ({
        key: t.key,
        category: t.category,
        kind: t.kind,
        subject: t.subject,
        personSubject: t.personSubject,
        variables: [...t.variables],
        filters: [...t.filters],
        repeats: t.repeats,
        groupScope: t.groupPermission !== undefined,
      })),
    };
  }

  @Endpoint({
    method: "GET",
    path: "applets",
    summary: "The applet catalogue: official and approved applets",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: PageQuery },
    response: AppletPageSchema,
  })
  async catalogue(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: z.infer<typeof PageQuery>,
  ): Promise<AppletPage> {
    const page = await this.automations.catalogue(authz.context, query);
    return { items: page.rows.map(toSummary), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/applets",
    summary: "The club's own applets",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubParamsSchema },
    response: AppletListSchema,
  })
  @RequiresEntitlement("automations")
  async clubApplets(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<AppletList> {
    const rows = await this.automations.clubApplets(tenantContext(authz, params.clubId));
    return { items: rows.map(toSummary) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/applets/:appletId",
    summary: "An applet the club may install or edit, with its versions and latest manifest",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubAppletParamsSchema },
    response: AppletSchema,
  })
  @RequiresEntitlement("automations")
  async applet(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubAppletParamsSchema>,
  ): Promise<Applet> {
    return this.toApplet(
      await this.automations.applet(tenantContext(authz, params.clubId), params.appletId),
    );
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets",
    summary: "Create an applet for the club's own use (private until offered)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateAppletSchema },
    response: AppletSchema,
    status: 201,
  })
  @RequiresEntitlement("automations")
  async createApplet(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: CreateAppletInput,
  ): Promise<Applet> {
    const context = tenantContext(authz, params.clubId);
    const id = await this.automations.createApplet(
      context,
      this.holds(authz, params.clubId),
      body.manifest,
    );
    return this.toApplet(await this.automations.applet(context, id));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets/:appletId/versions",
    summary: "A new version of the club's applet (one offered to the catalogue is reviewed again)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubAppletParamsSchema, body: CreateAppletSchema },
    response: AppletSchema,
    status: 201,
  })
  @RequiresEntitlement("automations")
  async newVersion(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubAppletParamsSchema>,
    @Body() body: CreateAppletInput,
  ): Promise<Applet> {
    const context = tenantContext(authz, params.clubId);
    await this.automations.newVersion(
      context,
      this.holds(authz, params.clubId),
      params.appletId,
      body.manifest,
    );
    return this.toApplet(await this.automations.applet(context, params.appletId));
  }

  // --- Applets as files (P3.10) --------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/applets/:appletId/versions/:versionId/manifest",
    summary: "A version's manifest, as a JSON file",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AppletVersionParamsSchema },
    response: AppletManifestSchema,
  })
  @RequiresEntitlement("automations")
  async manifestFile(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AppletVersionParamsSchema>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AppletManifest> {
    const manifest = await this.automations.manifestFile(
      tenantContext(authz, params.clubId),
      params.appletId,
      params.versionId,
    );
    // The key and version have a checked form (letters, digits, dots, dashes).
    void reply.header(
      "content-disposition",
      `attachment; filename="${manifest.key}-${manifest.version}.json"`,
    );
    return manifest;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets/import",
    summary: "An applet from a file: the club's own, to be reviewed before anyone installs it",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: ImportAppletSchema },
    response: AppletSchema,
    status: 201,
    rateLimit: { max: 30, timeWindowMs: 60_000 },
  })
  @RequiresEntitlement("automations")
  async importApplet(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: ImportAppletInput,
  ): Promise<Applet> {
    const context = tenantContext(authz, params.clubId);
    const id = await this.automations.importApplet(context, body.manifest);
    return this.toApplet(await this.automations.applet(context, id));
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets/:appletId/approval",
    summary: "Approve an imported applet after reading it: it can be installed",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubAppletParamsSchema, body: ApproveAppletSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async approveImport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubAppletParamsSchema>,
    @Body() body: ApproveAppletInput,
  ): Promise<null> {
    await this.automations.approveImport(
      tenantContext(authz, params.clubId),
      this.holds(authz, params.clubId),
      params.appletId,
      body.versionId,
    );
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets/:appletId/submit",
    summary: "Offer the club's applet to the catalogue (operators review it)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubAppletParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async submit(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubAppletParamsSchema>,
  ): Promise<null> {
    await this.automations.submit(tenantContext(authz, params.clubId), params.appletId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/applets/:appletId/withdraw",
    summary: "Take the club's applet out of the catalogue (installations keep working)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubAppletParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubAppletParamsSchema>,
  ): Promise<null> {
    await this.automations.withdraw(tenantContext(authz, params.clubId), params.appletId);
    return null;
  }

  // --- Installations -----------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/automations",
    summary: "The club's automations",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubParamsSchema },
    response: AutomationInstallationListSchema,
  })
  @RequiresEntitlement("automations")
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
  ): Promise<AutomationInstallationList> {
    const rows = await this.automations.installations(tenantContext(authz, params.clubId));
    const people = await this.present(
      authz,
      params.clubId,
      rows.map((r) => r.runAsPersonId),
    );
    return { items: rows.map((r) => toInstallation(r, people)) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/automations/:automationId",
    summary: "One automation",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema },
    response: AutomationInstallationSchema,
  })
  @RequiresEntitlement("automations")
  async one(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
  ): Promise<AutomationInstallation> {
    return this.installationOut(authz, params.clubId, params.automationId);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/automations",
    summary: "Install an applet's version with its parameters; it acts as the caller",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: InstallAutomationSchema },
    response: AutomationInstallationSchema,
    status: 201,
  })
  @RequiresEntitlement("automations")
  async install(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Body() body: InstallAutomationInput,
  ): Promise<AutomationInstallation> {
    const id = await this.automations.install(
      tenantContext(authz, params.clubId),
      this.holds(authz, params.clubId),
      body,
      await this.scopeOf(authz, params.clubId, body.groupId),
    );
    return this.installationOut(authz, params.clubId, id);
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/automations/:automationId",
    summary: "Change an automation: name, parameters, on or off, another version",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema, body: UpdateAutomationSchema },
    response: AutomationInstallationSchema,
  })
  @RequiresEntitlement("automations")
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
    @Body() body: UpdateAutomationInput,
  ): Promise<AutomationInstallation> {
    const context = tenantContext(authz, params.clubId);
    const change = (group: GroupScope | null) =>
      this.automations.update(
        context,
        this.holds(authz, params.clubId),
        params.automationId,
        body,
        group,
      );
    const its = await change(null);
    if (its) await change(await this.scopeOf(authz, params.clubId, its.groupId));
    return this.installationOut(authz, params.clubId, params.automationId);
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/automations/:automationId",
    summary: "Remove an automation (its run log goes with it)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
  ): Promise<null> {
    await this.automations.remove(tenantContext(authz, params.clubId), params.automationId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/automations/:automationId/preview",
    summary: "The steps as a chosen person would get them, nothing sent",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema, body: AutomationPreviewRequestSchema },
    response: AutomationPreviewSchema,
    status: 200,
  })
  @RequiresEntitlement("automations")
  async preview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
    @Body() body: AutomationPreviewRequest,
  ): Promise<AutomationPreview> {
    const personId = body.personId ?? authz.context.personId ?? null;
    const people = await this.present(authz, params.clubId, [personId]);
    const person = personId ? people.get(personId) : undefined;
    // A person the caller may not see is previewed as an example name.
    const steps = await this.automations.preview(
      tenantContext(authz, params.clubId),
      params.automationId,
      {
        personId: person ? person.id : null,
        personValues: personVariables(person, "Alex"),
        locale: body.locale,
        parameters: body.parameters,
      },
    );
    return { steps };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/automations/:automationId/test",
    summary: "Send the automation's messages to the caller only",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema },
    response: AutomationTestResultSchema,
    status: 200,
  })
  @RequiresEntitlement("automations")
  async test(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
  ): Promise<AutomationTestResult> {
    return {
      sent: await this.automations.test(tenantContext(authz, params.clubId), params.automationId),
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/automations/:automationId/runs",
    summary: "The run log, newest first (kept 90 days)",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationParamsSchema, query: PageQuery },
    response: AutomationRunPageSchema,
  })
  @RequiresEntitlement("automations")
  async runs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationParamsSchema>,
    @Query() query: z.infer<typeof PageQuery>,
  ): Promise<AutomationRunPage> {
    return this.runsOut(authz, params.clubId, params.automationId, query);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/automations/:automationId/runs/:runId/confirm",
    summary: "Let a run that reaches many people go ahead",
    tags: TAGS,
    access: { permission: "club.automations.manage", resource: "club" },
    request: { params: AutomationRunParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async confirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationRunParamsSchema>,
  ): Promise<null> {
    await this.automations.confirm(
      tenantContext(authz, params.clubId),
      params.automationId,
      params.runId,
    );
    return null;
  }

  // --- One group's automations (P3.10) --------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/applets",
    summary: "The applets the caller may install for the group, with their manifests",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupAppletListSchema,
  })
  @RequiresEntitlement("automations")
  async groupApplets(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<GroupAppletList> {
    const ref = resourceOf(authz, "group");
    const rows = await this.automations.groupApplets(
      tenantContext(authz, ref.clubId),
      this.holds(authz, ref.clubId),
      groupScopeOf(authz.actor, ref.groupId, ref),
    );
    return {
      items: rows.map((r) => ({
        ...toSummary(r),
        versionId: r.versionId,
        manifest: parsedManifest(r.manifest),
      })),
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/automations",
    summary: "The group's automations",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupParamsSchema },
    response: AutomationInstallationListSchema,
  })
  @RequiresEntitlement("automations")
  async groupList(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<AutomationInstallationList> {
    const { clubId, groupId } = resourceOf(authz, "group");
    const rows = await this.automations.installations(tenantContext(authz, clubId), { groupId });
    const people = await this.present(
      authz,
      clubId,
      rows.map((r) => r.runAsPersonId),
    );
    return { items: rows.map((r) => toInstallation(r, people)) };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/automations",
    summary: "Install an applet for the group; it acts as the caller, within the group",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: InstallGroupAutomationSchema },
    response: AutomationInstallationSchema,
    status: 201,
  })
  @RequiresEntitlement("automations")
  async groupInstall(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: InstallGroupAutomationInput,
  ): Promise<AutomationInstallation> {
    const ref = resourceOf(authz, "group");
    const id = await this.automations.install(
      tenantContext(authz, ref.clubId),
      this.holds(authz, ref.clubId),
      body,
      groupScopeOf(authz.actor, ref.groupId, ref),
    );
    return this.installationOut(authz, ref.clubId, id);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/automations/:automationId",
    summary: "One of the group's automations",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationParamsSchema },
    response: AutomationInstallationSchema,
  })
  @RequiresEntitlement("automations")
  async groupOne(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationParamsSchema>,
  ): Promise<AutomationInstallation> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return this.installationOut(authz, clubId, params.automationId, groupId);
  }

  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId/automations/:automationId",
    summary: "Change one of the group's automations: name, parameters, on or off, version",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationParamsSchema, body: UpdateAutomationSchema },
    response: AutomationInstallationSchema,
  })
  @RequiresEntitlement("automations")
  async groupUpdate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationParamsSchema>,
    @Body() body: UpdateAutomationInput,
  ): Promise<AutomationInstallation> {
    const ref = resourceOf(authz, "group");
    await this.automations.update(
      tenantContext(authz, ref.clubId),
      this.holds(authz, ref.clubId),
      params.automationId,
      body,
      groupScopeOf(authz.actor, ref.groupId, ref),
    );
    return this.installationOut(authz, ref.clubId, params.automationId, ref.groupId);
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/automations/:automationId",
    summary: "Remove one of the group's automations (its run log goes with it)",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async groupRemove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationParamsSchema>,
  ): Promise<null> {
    const { clubId, groupId } = resourceOf(authz, "group");
    await this.automations.remove(tenantContext(authz, clubId), params.automationId, { groupId });
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/automations/:automationId/test",
    summary: "Send the messages of the group's automation to the caller only",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationParamsSchema },
    response: AutomationTestResultSchema,
    status: 200,
  })
  @RequiresEntitlement("automations")
  async groupTest(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationParamsSchema>,
  ): Promise<AutomationTestResult> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return {
      sent: await this.automations.test(tenantContext(authz, clubId), params.automationId, {
        groupId,
      }),
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/automations/:automationId/runs",
    summary: "The run log of the group's automation, newest first (kept 90 days)",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationParamsSchema, query: PageQuery },
    response: AutomationRunPageSchema,
  })
  @RequiresEntitlement("automations")
  async groupRuns(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationParamsSchema>,
    @Query() query: z.infer<typeof PageQuery>,
  ): Promise<AutomationRunPage> {
    const { clubId, groupId } = resourceOf(authz, "group");
    return this.runsOut(authz, clubId, params.automationId, query, groupId);
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/automations/:automationId/runs/:runId/confirm",
    summary: "Let a run of the group's automation that reaches many people go ahead",
    tags: TAGS,
    access: { permission: "group.automations.manage", resource: "group" },
    request: { params: GroupAutomationRunParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("automations")
  async groupConfirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupAutomationRunParamsSchema>,
  ): Promise<null> {
    const { clubId, groupId } = resourceOf(authz, "group");
    await this.automations.confirm(
      tenantContext(authz, clubId),
      params.automationId,
      params.runId,
      { groupId },
    );
    return null;
  }

  // --- Reviews (operators) -----------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/applet-reviews",
    summary: "Applets offered to the catalogue, oldest first (operators)",
    tags: ["ops"],
    access: { permission: "ops.applets.review", resource: "platform" },
    response: AppletListSchema,
  })
  async reviews(@CurrentAuthorization() authz: RequestAuthorization): Promise<AppletList> {
    const rows = await this.automations.reviewQueue(operatorActor(authz.context));
    return { items: rows.map(toSummary) };
  }

  @Endpoint({
    method: "GET",
    path: "ops/applet-reviews/:appletId",
    summary: "An applet under review with its versions (operators: manifests and texts only)",
    tags: ["ops"],
    access: { permission: "ops.applets.review", resource: "platform" },
    request: { params: AppletParamsSchema },
    response: AppletSchema,
  })
  async review(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AppletParamsSchema>,
  ): Promise<Applet> {
    return this.toApplet(
      await this.automations.applet(operatorActor(authz.context), params.appletId),
    );
  }

  @Endpoint({
    method: "POST",
    path: "ops/applet-reviews/:appletId/decision",
    summary: "Approve, reject, ask for changes, block or unblock an applet (operators)",
    tags: ["ops"],
    access: { permission: "ops.applets.review", resource: "platform" },
    request: { params: AppletParamsSchema, body: AppletReviewDecisionSchema },
    response: z.null(),
    status: 204,
  })
  async decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AppletParamsSchema>,
    @Body() body: AppletReviewDecision,
  ): Promise<null> {
    await this.automations.review(operatorActor(authz.context), params.appletId, body);
    return null;
  }

  // --- The message page --------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/automation-messages/:clubId/:messageId",
    summary: "A message from the club, as the reader got it (their name filled in for them)",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: AutomationMessageParamsSchema, query: MessageQuerySchema },
    response: AutomationMessageSchema,
  })
  async message(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof AutomationMessageParamsSchema>,
    @Query() query: z.infer<typeof MessageQuerySchema>,
  ): Promise<AutomationMessage> {
    const row = await this.automations.message(
      tenantContext(authz, params.clubId),
      params.messageId,
    );
    const aboutId = row.aboutPersonId ?? authz.context.personId ?? null;
    const about = aboutId
      ? (await this.present(authz, row.clubId, [aboutId])).get(aboutId)
      : undefined;
    const locale = query.locale ?? localeOf(row.clubLocale) ?? "sv";
    const vars = (row.values.vars ?? {}) as Parameters<typeof variableValues>[0];
    const fill = (text: Record<string, string>, person: boolean) => {
      const picked = pickText(text, locale, row.clubLocale);
      if (!picked) return "";
      return renderTemplate(picked.text, picked.locale, {
        ...variableValues(vars, picked.locale, row.timeZone),
        ...(person ? personVariables(about) : {}),
      });
    };
    return {
      id: row.id,
      club: { id: row.clubId, name: row.clubName },
      title:
        pickText(row.values.titles ?? {}, locale, row.clubLocale)?.text ?? fill(row.title, false),
      body: fill(row.body, true),
      // The reader themselves are not "about" anyone.
      about: about && about.id !== authz.context.personId ? about : null,
      documents: row.documents,
      createdAt: iso(row.createdAt),
    };
  }

  // --- Mapping -----------------------------------------------------------------------

  private async installationOut(
    authz: RequestAuthorization,
    clubId: string,
    id: string,
    groupId?: string,
  ): Promise<AutomationInstallation> {
    const row = await this.automations.installation(tenantContext(authz, clubId), id, { groupId });
    const people = await this.present(authz, clubId, [row.runAsPersonId]);
    return toInstallation(row, people);
  }

  /**
   * The run log with the people it was about. Whose background check is
   * missing is for those who follow checks up: others see that it ran.
   */
  private async runsOut(
    authz: RequestAuthorization,
    clubId: string,
    id: string,
    query: z.infer<typeof PageQuery>,
    groupId?: string,
  ): Promise<AutomationRunPage> {
    const page = await this.automations.runs(tenantContext(authz, clubId), id, query, { groupId });
    const hidden =
      automationTrigger(page.triggerKey)?.category === "safety" &&
      !this.holds(authz, clubId)("club.background_checks.read");
    const people = await this.present(
      authz,
      clubId,
      hidden ? [] : page.rows.map((r) => r.subjectPersonId),
    );
    return { items: page.rows.map((r) => toRun(r, people)), nextCursor: page.nextCursor };
  }

  private toApplet(found: Awaited<ReturnType<AutomationsService["applet"]>>): Applet {
    return {
      ...toSummary(found.applet),
      versions: found.versions.map((v) => ({
        id: v.id,
        version: v.version,
        createdAt: iso(v.createdAt),
      })),
      manifest: parsedManifest(found.applet.manifest),
      // Versions newest first: the one before the latest.
      previousManifest: found.versions[1] ? parsedManifest(found.versions[1].manifest) : null,
      reviewNote: found.applet.reviewNote,
    };
  }

  private async present(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null | undefined)[],
  ): Promise<People> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), wanted);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }
}

function toInstallation(row: InstallationRow, people: People): AutomationInstallation {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    pausedReason: reason(row.pausedReason),
    applet: {
      id: row.appletId,
      key: row.appletKey,
      versionId: row.versionId,
      version: row.version,
      status: row.appletStatus,
      official: row.official,
    },
    trigger: row.triggerKey,
    group: row.group,
    updateAvailable: row.latestVersionId !== row.versionId ? row.latestVersion : null,
    parameters: row.parameters,
    runAs: people.get(row.runAsPersonId) ?? null,
    lastRunAt: row.lastRunAt ? iso(row.lastRunAt) : null,
    updatedAt: iso(row.updatedAt),
  };
}

function toRun(row: RunRow, people: People): AutomationRun {
  return {
    id: row.id,
    status: row.status,
    reason: reason(row.reasonCode),
    subject: row.subjectPersonId ? (people.get(row.subjectPersonId) ?? null) : null,
    step: row.step,
    recipients: row.recipients,
    nextStepAt: row.nextStepAt ? iso(row.nextStepAt) : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}
