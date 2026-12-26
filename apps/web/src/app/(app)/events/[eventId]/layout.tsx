// SPDX-License-Identifier: AGPL-3.0-only
// Every page of an event: its name and tabs on top (ADR 0055, rule 12).
import type { ReactNode } from "react";

import { EventFrame } from "../../../../components/thing-header.tsx";

export default async function EventFrameLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ eventId: string }>;
}) {
  return <EventFrame id={(await params).eventId}>{children}</EventFrame>;
}
