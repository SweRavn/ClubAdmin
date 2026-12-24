// SPDX-License-Identifier: AGPL-3.0-only
// A club's public pages (P3.11, ADR 0077): the frame around each of them.
// What the visitor's cookies say never reaches here (src/proxy.ts).
import type { ReactNode } from "react";

import { PublicFrame } from "../../../components/public-site.tsx";
import { getPublicSite, publicLinks } from "../../../server/public-pages.ts";

export const dynamic = "force-dynamic";

export default async function PublicLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [site, links] = await Promise.all([getPublicSite(slug), publicLinks(slug)]);
  return (
    <PublicFrame site={site} links={links}>
      {children}
    </PublicFrame>
  );
}
