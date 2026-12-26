// SPDX-License-Identifier: AGPL-3.0-only
// Notes at a match (P3.22 part B): the bar at the bottom of the match
// screen, one's own notes to read, hear, change, share and delete, and
// those the team's other coaches share.

import { MATCH_NOTE_RETENTION_DAYS, MATCH_NOTE_TEXT_MAX, personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, Alert, Linking, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import { type MatchNotes, type ShownNote, useMatchNotes } from "../api/match-notes.ts";
import { useTheme } from "../theme.ts";
import { SwitchField } from "./form.tsx";
import { clockText } from "./match-logic.ts";
import { Sheet } from "./match-parts.tsx";
import { playNote, type Recording, stopPlaying, useNoteRecorder } from "./match-recorder.ts";
import { Text, TextInput } from "./text.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** Always in reach: speak, write, and the way to the timeline. */
export function MatchBar({
  activityId,
  offset,
  notes = false,
  rules,
}: {
  activityId: string;
  offset: number;
  notes?: boolean | undefined;
  /** Where the form's rules are (P3.24); left out when there are none. */
  rules?: string | null;
}) {
  const t = useTranslations("matches");
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const store = useMatchNotes(activityId, offset, notes);
  const [writing, setWriting] = useState(false);
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: theme.space(2),
          paddingHorizontal: theme.layout.screen,
          paddingTop: theme.space(2),
          paddingBottom: theme.space(2) + insets.bottom,
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
        }}
        testID="match-bar"
      >
        {notes ? (
          <>
            <RecordButton onRecorded={store.add} />
            <Button
              kind="secondary"
              label={t("notes.write")}
              onPress={() => setWriting(true)}
              testID="match-note-write"
            />
          </>
        ) : null}
        <Button
          kind="secondary"
          label={t("timeline.open")}
          onPress={() => router.push(`/match-log/${activityId}`)}
          testID="match-timeline"
        />
        {rules ? (
          <Button
            kind="secondary"
            label={t("rules")}
            onPress={() => router.push(rules)}
            testID="match-rules"
          />
        ) : null}
      </View>
      {writing ? <NoteSheet notes={store} note={null} onClose={() => setWriting(false)} /> : null}
    </>
  );
}

function RecordButton({ onRecorded }: { onRecorded: MatchNotes["add"] }) {
  const t = useTranslations("matches.notes");
  const theme = useTheme();
  const recorded = useCallback(
    ({ bytes, seconds, startedAt }: Recording) => {
      onRecorded({ startedAt, recording: { bytes, seconds } });
      AccessibilityInfo.announceForAccessibility(t("saved"));
    },
    [onRecorded, t],
  );
  const denied = useCallback(() => {
    Alert.alert(t("title"), t("noPermission"), [
      { text: t("openSettings"), onPress: () => void Linking.openSettings() },
      { text: "OK" },
    ]);
  }, [t]);
  const { startedAt, pressIn, pressOut, toggle } = useNoteRecorder({
    onRecorded: recorded,
    onDenied: denied,
  });
  const on = startedAt !== null;
  return (
    <>
      {on ? (
        <View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          testID="match-recording"
          style={{ width: "100%", gap: theme.space(1) }}
        >
          <Elapsed since={startedAt} />
          <Muted>{t("noHealth")}</Muted>
        </View>
      ) : null}
      <Pressable
        onPressIn={pressIn}
        onPressOut={pressOut}
        accessibilityRole="button"
        accessibilityLabel={t(on ? "stop" : "hold")}
        accessibilityHint={t("holdHint")}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={toggle}
        testID="match-note-record"
        style={{
          flex: 1,
          minHeight: theme.touch,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: theme.space(3),
          backgroundColor: on ? theme.colors.danger : theme.colors.accent,
        }}
      >
        <Text
          style={{
            color: on ? theme.colors.surface : theme.colors.accentFg,
            fontSize: theme.type.body,
            fontWeight: "600",
            textAlign: "center",
          }}
        >
          {t(on ? "stop" : "hold")}
        </Text>
      </Pressable>
    </>
  );
}

function Elapsed({ since }: { since: number }) {
  const t = useTranslations("matches.notes");
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <Body style={{ fontWeight: "600", fontVariant: ["tabular-nums"] }}>
      {t("recording", { time: clockText(Math.max(0, now - since)) })}
    </Body>
  );
}

/** Writing a note, or one's own note to change, share and delete. */
export function NoteSheet({
  notes,
  note,
  onClose,
}: {
  notes: MatchNotes;
  note: ShownNote | null;
  onClose: () => void;
}) {
  const t = useTranslations("matches.notes");
  const theme = useTheme();
  const [text, setText] = useState(note?.text ?? "");
  const [shared, setShared] = useState(note?.shared ?? false);
  const written = text.trim() === "" ? null : text.trim();
  return (
    <Sheet
      title={t(note ? "edit" : "new")}
      onClose={onClose}
      testID={note ? "match-note-edit" : "match-note-new"}
    >
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(2) }}>
        {note?.audio ? <PlayButton notes={notes} note={note} /> : null}
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          autoFocus={note === null}
          maxLength={MATCH_NOTE_TEXT_MAX}
          accessibilityLabel={t("text")}
          placeholder={t("text")}
          placeholderTextColor={theme.colors.muted}
          testID="match-note-text"
          style={{
            minHeight: 72,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            padding: theme.space(3),
            color: theme.colors.fg,
            fontSize: theme.type.body,
            textAlignVertical: "top",
          }}
        />
        <Muted>{t("noHealth")}</Muted>
        <SwitchField
          name="match-note-share"
          label={t("share")}
          value={shared}
          onChange={setShared}
        />
        <Button
          label={t("save")}
          disabled={written === null && !note?.audio}
          onPress={() => {
            if (note) notes.change(note, { text: written, shared });
            else notes.add({ text: written!, shared });
            onClose();
          }}
          testID="match-note-save"
        />
        {note ? (
          <Button
            kind="danger"
            label={t("delete")}
            onPress={() => {
              stopPlaying();
              notes.remove(note.id);
              onClose();
            }}
            testID="match-note-delete"
          />
        ) : null}
      </View>
    </Sheet>
  );
}

function PlayButton({ notes, note }: { notes: MatchNotes; note: ShownNote }) {
  const t = useTranslations("matches.notes");
  const { audio } = note;
  if (!audio) return null;
  if (audio.status === "processing" || audio.status === "uploading") {
    return <Muted>{t("processing")}</Muted>;
  }
  if (audio.status === "failed") return <Muted>{t("failed")}</Muted>;
  return (
    <LinkButton
      label={t("play", { seconds: audio.seconds })}
      onPress={() => {
        notes
          .listen(note.id)
          .then((source) => playNote(note.id, source))
          .catch(() => Alert.alert(t("title"), t("playFailed")));
      }}
      testID={`match-note-play-${note.id}`}
    />
  );
}

/** A note in a list; one's own opens. */
export function NoteRow({
  notes,
  note,
  when,
  last,
  onOpen,
}: {
  notes: MatchNotes;
  note: ShownNote;
  /** The match minute, in the timeline. */
  when?: ReactNode;
  last: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("matches.notes");
  const theme = useTheme();
  const whose = note.mine
    ? t(note.shared ? "shared" : "private")
    : note.author
      ? t("from", { person: personLabel(note.author) })
      : t("fromSomeone");
  return (
    <Row last={last} testID={`match-note-${note.id}`} {...(note.mine ? { onPress: onOpen } : {})}>
      <View style={{ flexDirection: "row", gap: theme.space(3) }}>
        {when}
        <View style={{ flex: 1 }}>
          {note.text ? <Body>{note.text}</Body> : null}
          <PlayButton notes={notes} note={note} />
          <Muted>{note.unsent ? `${whose} · ${t("unsent")}` : whose}</Muted>
          {note.refused ? <Muted>{t("refused")}</Muted> : null}
        </View>
      </View>
    </Row>
  );
}

/** For a club that has notes but no playing time: a screen of its own. */
export function MatchNotesOnly({ activityId }: { activityId: string }) {
  const t = useTranslations("matches");
  const theme = useTheme();
  const notes = useMatchNotes(activityId, 0);
  // "new", or the ID of the note that is open.
  const [open, setOpen] = useState<string | null>(null);
  const note = notes.notes.find((n) => n.id === open) ?? null;
  useEffect(() => stopPlaying, []);
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="match-off">
      <ScrollView
        contentContainerStyle={{ padding: theme.layout.screen, gap: theme.layout.sections }}
      >
        <Muted>{t("off")}</Muted>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
          <RecordButton onRecorded={notes.add} />
          <Button
            kind="secondary"
            label={t("notes.write")}
            onPress={() => setOpen("new")}
            testID="match-note-write"
          />
        </View>
        <Section title={t("notes.title")} testID="match-notes">
          {notes.notes.length === 0 ? (
            <Row last>
              <Muted>{t("notes.none")}</Muted>
            </Row>
          ) : (
            notes.notes.map((n, index) => (
              <NoteRow
                key={n.id}
                notes={notes}
                note={n}
                last={index === notes.notes.length - 1}
                onOpen={() => setOpen(n.id)}
              />
            ))
          )}
        </Section>
        <Muted>{t("notes.kept", { days: MATCH_NOTE_RETENTION_DAYS })}</Muted>
      </ScrollView>
      {open === "new" || note ? (
        <NoteSheet key={open} notes={notes} note={note} onClose={() => setOpen(null)} />
      ) : null}
    </View>
  );
}
