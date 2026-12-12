// SPDX-License-Identifier: AGPL-3.0-only
// A message from the club (P3.18, ADR 0066): what an automation sent the
// caller, opened from its notice: the title, the Markdown body in the
// app's language, whom it is about (the caller's ward, for guardians, if
// visible) and the attached documents, which open in "Mina dokument".
import { Stack, useRouter } from "expo-router";
import { useFormatter, useLocale, useTranslations } from "use-intl";

import { useAutomationMessage } from "../../../../api/automations.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function MessageScreen() {
  const clubId = useIdParam("clubId");
  const messageId = useIdParam("messageId");
  if (!clubId || !messageId) return <NotFound />;
  return <Message clubId={clubId} messageId={messageId} />;
}

function Message({ clubId, messageId }: { clubId: string; messageId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const message = useAutomationMessage(clubId, messageId, locale);
  useProtectScreen(message.data?.about?.protected === true, `message-${messageId}`);
  if (message.isError)
    return (
      <Screen>
        <ErrorView error={message.error} onRetry={() => void message.refetch()} />
      </Screen>
    );
  const m = message.data;
  if (!m) return <Loading label={t("common.loading")} />;
  return (
    <Screen
      refreshing={message.isRefetching}
      onRefresh={() => void message.refetch()}
      testID="automation-message"
    >
      <Stack.Screen options={{ title: t("automations.message.title") }} />
      <DataAge updatedAt={message.dataUpdatedAt} />
      <Heading>{m.title}</Heading>
      <Muted>
        {[
          t("automations.message.from", { club: m.club.name }),
          format.dateTime(new Date(m.createdAt), { dateStyle: "medium" }),
        ].join(" · ")}
      </Muted>
      {m.about ? (
        <>
          <Muted>{t("automations.message.about")}</Muted>
          <PersonName person={m.about} />
        </>
      ) : null}
      <Markdown source={m.body} testID="automation-message-body" />
      {m.documents.length > 0 ? (
        <Section title={t("automations.message.documents")}>
          {m.documents.map((d) => (
            <LinkButton
              key={d.id}
              label={d.name}
              onPress={() => router.push("/documents")}
              testID="automation-message-document"
            />
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
