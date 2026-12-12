// SPDX-License-Identifier: AGPL-3.0-only
// An item of the club's watches in the app (P3.19 part A): its source and
// date, the title (bold while unread), the source's short summary, and
// what can be done with it: open it at the source, mark it read, forward
// it as the club's announcement draft. Public news, never personal data.
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import type { WatchItem } from "../api/watches.ts";
import { useTheme } from "../theme.ts";
import { Body, Button, Muted, Row } from "./ui.tsx";

type Names = WatchItem["source"]["name"];

/** A source's name in the app's language, else another one given. */
export function sourceName(names: Names, locale: string): string {
  return names[locale as "sv"] ?? names.sv ?? names.nb ?? names.en ?? "";
}

export function WatchItemRow({
  item,
  locale,
  last,
  canForward,
  disabled,
  onOpen,
  onRead,
  onForward,
}: {
  item: WatchItem;
  locale: string;
  last: boolean;
  /** Manages the club's watches and may send its announcements. */
  canForward: boolean;
  /** Offline: nothing can be changed. */
  disabled: boolean;
  onOpen: (link: string) => void;
  onRead: () => void;
  onForward: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const theme = useTheme();
  const unread = item.readAt === null;
  return (
    <Row last={last} testID={`watch-row-${unread ? "unread" : "read"}`}>
      <Muted>
        {[
          sourceName(item.source.name, locale),
          item.publishedAt
            ? format.dateTime(new Date(item.publishedAt), { dateStyle: "medium" })
            : null,
          unread ? t("watches.unread") : null,
          item.forwardedAnnouncementId
            ? t("watches.forwarded")
            : item.handledAt
              ? t("watches.handled")
              : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
      <Body
        style={{ fontWeight: unread ? "700" : "400" }}
        testID={`watch-item-title-${unread ? "unread" : "read"}`}
      >
        {item.title}
      </Body>
      {item.summary ? <Muted>{item.summary}</Muted> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {item.link ? (
          <Button
            label={t("watches.openLink")}
            kind="secondary"
            onPress={() => onOpen(item.link ?? "")}
            testID="watch-item-open"
          />
        ) : null}
        {unread ? (
          <Button
            label={t("watches.markRead")}
            kind="secondary"
            disabled={disabled}
            onPress={onRead}
            testID="watch-mark-read"
          />
        ) : null}
        {canForward && !item.forwardedAnnouncementId ? (
          <Button
            label={t("watches.forwardAction")}
            kind="secondary"
            disabled={disabled}
            onPress={onForward}
            testID="watch-item-forward"
          />
        ) : null}
      </View>
    </Row>
  );
}
