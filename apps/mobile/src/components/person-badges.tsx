// SPDX-License-Identifier: AGPL-3.0-only
// A person's badges in a club (P3.23 part C); nothing when there are none or
// the viewer may not see them.
import { useFormatter, useTranslations } from "use-intl";

import { usePersonBadges } from "../api/badges.ts";
import { Body, Muted, Row, Section } from "./ui.tsx";

export function PersonBadges({ personId, clubId }: { personId: string; clubId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const items = usePersonBadges(personId, clubId).data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Section title={t("badges.title")} testID="person-badges">
      {items.map(({ id, badge, awardedOn }, i) => (
        <Row key={id} last={i === items.length - 1}>
          <Body style={{ fontWeight: "600" }}>{badge.name}</Body>
          {badge.description ? <Muted>{badge.description}</Muted> : null}
          <Muted>
            {format.dateTime(new Date(`${awardedOn}T00:00:00Z`), {
              dateStyle: "long",
              timeZone: "UTC",
            })}
          </Muted>
        </Row>
      ))}
    </Section>
  );
}
