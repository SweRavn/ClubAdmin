// SPDX-License-Identifier: AGPL-3.0-only
// What the training library's controllers share: the caller's context, and
// an item with its author as the caller may see them (ADR 0022).
import type { TrainingItem } from "@laganda/shared";

import {
  permits,
  type PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import type { PeopleService } from "../people/index.ts";
import type { TrainingContext, TrainingItemView } from "./training-library.service.ts";

export function trainingContextOf(authz: RequestAuthorization): TrainingContext {
  const club = resourceOf(authz, "club");
  return {
    tenant: tenantContext(authz, club.clubId),
    manages: permits(authz.actor, "club.training_library.manage", club),
    shares: permits(authz.actor, "club.training_library.share", club),
  };
}

export async function presentTrainingItem(
  authz: RequestAuthorization,
  { authorId, ...item }: TrainingItemView,
  people: PeopleService,
  presenter: PersonPresenter,
): Promise<TrainingItem> {
  const { clubId } = resourceOf(authz, "club");
  const [author] = authorId ? await people.summaries(tenantContext(authz, clubId), [authorId]) : [];
  return {
    ...item,
    author: author ? await presenter.presentOne(authz, clubId, author) : null,
  };
}
