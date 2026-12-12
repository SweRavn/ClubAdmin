// SPDX-License-Identifier: AGPL-3.0-only
// Bevakningar in the app (P3.19 part A): the club's inbox of news from the
// sources it follows, newest first, from the cache at once (ADR 0040).
// "Öppna nyheten" opens the source's page in the browser; marking read is
// one tap (shown at once, undone if refused); "Skicka vidare" makes the
// club's announcement draft, which is reviewed and sent on the web (the app
// shows no drafts), so the app confirms it. Choosing sources is web only.
import { Stack } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";

import { useMyPermissions } from "../../../../../api/queries.ts";
import {
  useForwardWatchItem,
  useMarkWatchRead,
  useWatchItems,
} from "../../../../../api/watches.ts";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import { holds } from "../../../../../components/roles.ts";
import { useIdParam } from "../../../../../components/route-id.ts";
import { ActionError } from "../../../../../components/step-up.tsx";
import {
  Banner,
  Button,
  EmptyState,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { WatchItemRow } from "../../../../../components/watches.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function WatchesScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Watches clubId={clubId} />;
}

function Watches({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const online = useOnline();
  const list = useWatchItems(clubId);
  const my = useMyPermissions(clubId);
  const read = useMarkWatchRead(clubId);
  const forward = useForwardWatchItem(clubId);
  const [forwarded, setForwarded] = useState(false);
  const canForward =
    holds(my.data, "club.watches.manage") && holds(my.data, "club.announcements.send");
  if (list.isError && !list.data)
    return (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    );
  if (!list.data) return <Loading label={t("common.loading")} />;
  const items = list.data.pages.flatMap((p) => p.items);
  return (
    <Screen
      refreshing={list.isRefetching && !list.isFetchingNextPage}
      onRefresh={() => void list.refetch()}
      testID="watches-screen"
    >
      <Stack.Screen options={{ title: t("watches.title") }} />
      <DataAge updatedAt={list.dataUpdatedAt} />
      <Muted>{t("watches.intro")}</Muted>
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {forwarded ? <Banner testID="watch-forwarded">{t("watches.forwardedConfirm")}</Banner> : null}
      <ActionError
        error={read.error ?? forward.error}
        retry={() => {
          if (forward.error && forward.variables) forward.mutate(forward.variables);
          else if (read.variables) read.mutate(read.variables);
        }}
      >
        <FormError errors={formErrorsOf(forward.error ?? read.error)} />
      </ActionError>
      {items.length === 0 ? (
        <EmptyState title={t("watches.empty")} body={t("watches.webOnly")} />
      ) : (
        <Section title={t("watches.inbox")}>
          {items.map((item, index) => (
            <WatchItemRow
              key={item.id}
              item={item}
              locale={locale}
              last={index === items.length - 1}
              canForward={canForward}
              disabled={!online}
              onOpen={(link) => void WebBrowser.openBrowserAsync(link)}
              onRead={() => read.mutate(item.id)}
              onForward={() => forward.mutate(item.id, { onSuccess: () => setForwarded(true) })}
            />
          ))}
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          label={t("watches.showMore")}
          kind="secondary"
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="watches-more"
        />
      ) : null}
      <Muted>{t("watches.webOnly")}</Muted>
    </Screen>
  );
}
