// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, ADR 0078). Both
// reading and choosing need `activity.training_plans.manage`: whoever
// manages one of the groups' activities. Members get 403.
import {
  ActivityParamsSchema,
  type ActivityTrainingPlans,
  ActivityTrainingPlansSchema,
  type PutActivityTrainingPlansInput,
  PutActivityTrainingPlansSchema,
  type PutSeriesTrainingPlansInput,
  PutSeriesTrainingPlansSchema,
  SeriesParamsSchema,
  type SeriesTrainingPlans,
  SeriesTrainingPlansSchema,
  type z,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { TrainingPlansService } from "./training-plans.service.ts";

const TAGS = ["training-library"];
const ACCESS = { permission: "activity.training_plans.manage", resource: "activity" } as const;

function of(authz: RequestAuthorization) {
  const { clubId, groups } = resourceOf(authz, "activity");
  return { context: tenantContext(authz, clubId), groupIds: groups.map((g) => g.groupId) };
}

@Controller()
export class TrainingPlansController {
  private readonly plans: TrainingPlansService;

  constructor(plans: TrainingPlansService) {
    this.plans = plans;
  }

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/training-plans",
    summary: "The activity's training plan, its own or its series', whole; for its leaders",
    tags: TAGS,
    access: ACCESS,
    request: { params: ActivityParamsSchema },
    response: ActivityTrainingPlansSchema,
  })
  getActivityPlans(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
  ): Promise<ActivityTrainingPlans> {
    return this.plans.activityPlans(of(authz).context, params.activityId);
  }

  @Endpoint({
    method: "PUT",
    path: "activities/:activityId/training-plans",
    summary: "Choose the activity's own training plan, in order; its series keeps its plan",
    tags: TAGS,
    access: ACCESS,
    request: { params: ActivityParamsSchema, body: PutActivityTrainingPlansSchema },
    response: ActivityTrainingPlansSchema,
  })
  putActivityPlans(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ActivityParamsSchema>,
    @Body() body: PutActivityTrainingPlansInput,
  ): Promise<ActivityTrainingPlans> {
    const { context, groupIds } = of(authz);
    return this.plans.setActivityPlans(context, params.activityId, groupIds, body);
  }

  @Endpoint({
    method: "GET",
    path: "activity-series/:seriesId/training-plans",
    summary: "The series' training plan now and the coming ones, each from its date",
    tags: TAGS,
    access: ACCESS,
    request: { params: SeriesParamsSchema },
    response: SeriesTrainingPlansSchema,
  })
  getSeriesPlans(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof SeriesParamsSchema>,
  ): Promise<SeriesTrainingPlans> {
    const { context, groupIds } = of(authz);
    return this.plans.seriesPlans(context, params.seriesId, groupIds);
  }

  @Endpoint({
    method: "PUT",
    path: "activity-series/:seriesId/training-plans",
    summary: "Choose the series' training plan from a date on",
    tags: TAGS,
    access: ACCESS,
    request: { params: SeriesParamsSchema, body: PutSeriesTrainingPlansSchema },
    response: SeriesTrainingPlansSchema,
  })
  putSeriesPlans(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof SeriesParamsSchema>,
    @Body() body: PutSeriesTrainingPlansInput,
  ): Promise<SeriesTrainingPlans> {
    const { context, groupIds } = of(authz);
    return this.plans.setSeriesPlans(context, params.seriesId, groupIds, body);
  }
}
