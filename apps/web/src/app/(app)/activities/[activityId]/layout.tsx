// SPDX-License-Identifier: AGPL-3.0-only
// Every page of an activity: its name and tabs on top (ADR 0055, rule 12).
import type { ReactNode } from "react";

import { ActivityFrame } from "../../../../components/thing-header.tsx";

export default async function ActivityFrameLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ activityId: string }>;
}) {
  return <ActivityFrame id={(await params).activityId}>{children}</ActivityFrame>;
}
