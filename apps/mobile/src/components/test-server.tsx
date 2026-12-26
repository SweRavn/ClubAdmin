// SPDX-License-Identifier: AGPL-3.0-only
// What is seen of the test server (S.4, ADR 0086): the band over every screen
// with the way back, the choice in the settings, and what goes on without
// being seen: asking production whether the person still has the right, and
// taking notices and links from outside back to production.

import { getLocales } from "expo-localization";
import * as Notifications from "expo-notifications";
import { router, useRootNavigationState } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  Component,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Alert, AppState, Pressable, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useTranslations } from "use-intl";

import { unsentInMatches } from "../api/match-unsent.ts";
import { usePendingWrites } from "../api/outbox.ts";
import { useMe } from "../api/queries.ts";
import { wipeTestData } from "../cache/test-data.ts";
import { resolveLocale } from "../i18n/locale.ts";
import { I18nProvider } from "../i18n/provider.tsx";
import { HAS_TEST_SERVER, ON_TEST_SERVER, serverState } from "../server.ts";
import { linkFromOutside, takeLink } from "../state/kept-link.ts";
import { CHECK_EVERY_MS, mayStay } from "../state/production-check.ts";
import { appRoute } from "../state/push.ts";
import { toProduction as changeToProduction } from "../state/server-switch.ts";
import { type Session, useSession } from "../state/session.tsx";
import { TEST_BAND, useTheme } from "../theme.ts";
import { Text } from "./text.tsx";
import { Body, Heading, Muted, Row, Screen, Section } from "./ui.tsx";

/** Around everything, also the login and "update required". Nothing on production. */
export function TestServerFrame({ children }: { children: ReactNode }) {
  if (!ON_TEST_SERVER) return children;
  return <Frame>{children}</Frame>;
}

function Frame({ children }: { children: ReactNode }) {
  const { toProduction } = useSession();
  return (
    <Banded toProduction={toProduction}>
      {children}
      <NoticesFromProduction />
      <LinksFromOutside />
    </Banded>
  );
}

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/** The band, what is under it, and the question to production, which goes on whatever is shown. */
function Banded({
  toProduction,
  children,
}: {
  toProduction: Session["toProduction"];
  children: ReactNode;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS;
  return (
    <View style={{ flex: 1 }}>
      <Band insets={insets} onBack={() => void toProduction()} />
      {/* The band has taken the room under the phone's status bar. */}
      <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
      <RightWatcher toProduction={toProduction} />
    </View>
  );
}

function Band({ insets, onBack }: { insets: typeof NO_INSETS; onBack: () => void }) {
  const t = useTranslations("mobile.testServer");
  const theme = useTheme();
  return (
    <>
      <StatusBar style="dark" />
      <View
        style={{
          backgroundColor: TEST_BAND.bg,
          paddingTop: insets.top,
          paddingLeft: insets.left + theme.space(3),
          paddingRight: insets.right + theme.space(3),
          flexDirection: "row",
          // Large text: the button goes to a line of its own instead of out of the screen.
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: theme.space(2),
        }}
        testID="test-server-band"
      >
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={t("bandLabel")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space(2),
            flexGrow: 1,
            flexShrink: 1,
          }}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24">
            <Path
              d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9"
              stroke={TEST_BAND.fg}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Svg>
          <Text
            style={{
              color: TEST_BAND.fg,
              fontWeight: "700",
              fontSize: theme.type.body,
              flexShrink: 1,
            }}
          >
            {t("band")}
          </Text>
        </View>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={t("backLabel")}
          style={{ minHeight: theme.touch, minWidth: theme.touch, justifyContent: "center" }}
          testID="test-server-back"
        >
          <Text
            style={{
              color: TEST_BAND.fg,
              fontWeight: "700",
              fontSize: theme.type.body,
              textDecorationLine: "underline",
            }}
          >
            {t("back")}
          </Text>
        </Pressable>
      </View>
    </>
  );
}

/**
 * Around the whole app: what the test server answers may be wrong enough to
 * stop the app's screens, at every start. The band, the way back and the
 * question to production are left then too, without anything of the session.
 */
export function TestServerRescue({ children }: { children: ReactNode }) {
  return ON_TEST_SERVER ? <Rescue>{children}</Rescue> : children;
}

/** Without the session's tokens, which are the test server's: losing them costs nothing. */
const backWithoutSession: Session["toProduction"] = (back) =>
  changeToProduction({ hold: () => Promise.resolve(), resume: () => undefined }, back);

class Rescue extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <I18nProvider
        locale={resolveLocale({ deviceLocales: getLocales().map((l) => l.languageTag) })}
        timeZone="UTC"
      >
        <Banded toProduction={backWithoutSession}>
          <Stopped />
        </Banded>
      </I18nProvider>
    );
  }
}

function Stopped() {
  const t = useTranslations("mobile.testServer");
  return (
    <Screen testID="test-server-stopped">
      <Heading>{t("stoppedTitle")}</Heading>
      <Body>{t("stoppedBody")}</Body>
    </Screen>
  );
}

const HOUR_MS = 60 * 60_000;

/** Asks production at each start, and when a day has passed since the last yes. */
function RightWatcher({ toProduction }: { toProduction: Session["toProduction"] }) {
  useEffect(() => {
    let mounted = true;
    let asking = false;
    const ask = () => {
      if (asking) return;
      asking = true;
      void mayStay()
        .then((may) => (may || !mounted ? undefined : toProduction({ wipe: true })))
        .finally(() => {
          asking = false;
        });
    };
    const askIfDue = () => {
      if (Math.abs(Date.now() - serverState.confirmedAt()) >= CHECK_EVERY_MS) ask();
    };
    ask();
    const timer = setInterval(askIfDue, HOUR_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") askIfDue();
    });
    return () => {
      mounted = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [toProduction]);
  return null;
}

/** A tapped notice is production's: the test server has no push address to send to. */
function NoticesFromProduction() {
  const { toProduction } = useSession();
  useEffect(() => {
    let mounted = true;
    const open = (response: Notifications.NotificationResponse | null) => {
      const request = response?.notification.request;
      const link = request?.content.data?.link;
      if (!mounted || !request || typeof link !== "string") return;
      // Tapped before the change, and opened then.
      if (request.identifier === serverState.seenNotice()) return;
      void toProduction({ path: appRoute(link) });
    };
    void Notifications.getLastNotificationResponseAsync().then(open, () => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [toProduction]);
  return null;
}

/** An invitation or another link into the app (app/+native-intent.ts): opened in production, or not at all. */
function LinksFromOutside() {
  const t = useTranslations("mobile.testServer");
  const { toProduction } = useSession();
  const path = useSyncExternalStore(linkFromOutside.subscribe, linkFromOutside.get);
  useEffect(() => {
    if (!path) return;
    Alert.alert(
      t("linkTitle"),
      t("linkBody"),
      [
        { text: t("stay"), style: "cancel", onPress: () => linkFromOutside.set(null) },
        {
          text: t("openThere"),
          onPress: () => {
            linkFromOutside.set(null);
            void toProduction({ path });
          },
        },
      ],
      { cancelable: false },
    );
  }, [path, t, toProduction]);
  return null;
}

/** Production: opens what was tapped on the test server, and clears up after a right that ended. */
export function BackFromTestServer() {
  return ON_TEST_SERVER ? null : <Arrival />;
}

/** The app started now: an answer older than this is what was kept on the phone. */
const startedAt = Date.now();

function Arrival() {
  const { status } = useSession();
  const me = useMe();
  const ready = useRootNavigationState()?.key !== undefined;
  useEffect(() => {
    if (!ready || status === "starting") return;
    const signedIn = status === "signedIn";
    void takeLink((path) => signedIn || /^\/join\/(?!code)/.test(path)).then((path) => {
      if (path) router.push(path);
    });
  }, [ready, status]);

  const mayNot = me.data !== undefined && me.data.testServer !== true;
  const fresh = me.dataUpdatedAt > startedAt;
  useEffect(() => {
    if (mayNot && fresh) void wipeTestData({ inUse: true });
  }, [mayNot, fresh]);
  return null;
}

/** "Server" in the settings: only with the right, and an app that knows of a test server. */
export function ServerChoice() {
  const t = useTranslations("mobile.testServer");
  const tm = useTranslations("mobile");
  const theme = useTheme();
  const me = useMe();
  const { toTestServer, toProduction } = useSession();
  const pending = usePendingWrites().length;
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);
  if (!HAS_TEST_SERVER) return null;
  if (!ON_TEST_SERVER && me.data?.testServer !== true) return null;

  const change = async () => {
    if (busy.current) return;
    busy.current = true;
    setMessage(null);
    const result = await toTestServer();
    busy.current = false;
    if (result !== "changed") setMessage(t(result === "no-right" ? "noRight" : "failed"));
  };
  const ask = () => {
    const unsent = pending + unsentInMatches();
    const body = [
      t("askBody"),
      t("askPassword"),
      ...(unsent > 0 ? [t("unsent", { count: unsent })] : []),
    ];
    Alert.alert(t("askTitle"), body.join("\n\n"), [
      { text: tm("cancel"), style: "cancel" },
      { text: t("change"), onPress: () => void change() },
    ]);
  };
  const row = (label: string, chosen: boolean, onPress: () => void, testID: string) => {
    const text = chosen ? `${label} · ${tm("selected")}` : label;
    return (
      <Row
        {...(chosen ? {} : { onPress })}
        accessibilityLabel={text}
        last={testID === "server-test"}
        testID={testID}
      >
        <Body style={{ fontWeight: chosen ? "700" : "400" }}>{text}</Body>
      </Row>
    );
  };
  return (
    <Section title={t("title")}>
      <Muted>{t("hint")}</Muted>
      {row(t("production"), !ON_TEST_SERVER, () => void toProduction(), "server-production")}
      {row(t("test"), ON_TEST_SERVER, ask, "server-test")}
      {message ? (
        <Body style={{ color: theme.colors.danger }} testID="server-message">
          {message}
        </Body>
      ) : null}
    </Section>
  );
}
