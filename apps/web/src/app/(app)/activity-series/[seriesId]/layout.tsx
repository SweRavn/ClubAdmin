// SPDX-License-Identifier: AGPL-3.0-only
// Every page of a series: its name and tabs on top (ADR 0055, rule 12).
import type { ReactNode } from "react";

import { SeriesFrame } from "../../../../components/thing-header.tsx";

export default async function SeriesFrameLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ seriesId: string }>;
}) {
  return <SeriesFrame id={(await params).seriesId}>{children}</SeriesFrame>;
}
