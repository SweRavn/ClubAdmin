// SPDX-License-Identifier: AGPL-3.0-only
// Recording and playing spoken notes (P3.22 part B). Hold to speak, or tap
// to start and tap again to stop (also how a screen reader does it). The
// file the recorder writes is read into the encrypted store and deleted at
// once (api/match-notes.ts).

import { MATCH_NOTE_SECONDS_MAX } from "@laganda/shared";
import {
  createAudioPlayer,
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";

import { recordingFile } from "../api/match-notes-outbox.ts";

/** Speech: one channel at 48 kbit/s, a minute is about 360 kB. */
const SPEECH = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 48_000,
};
/** Shorter than this is a tap: it goes on until the next one. */
const TAP_MS = 400;

export interface Recording {
  bytes: ArrayBuffer;
  seconds: number;
  startedAt: number;
}

const discard = (uri: string) => {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone.
  }
};

export function useNoteRecorder({
  onRecorded,
  onDenied,
}: {
  onRecorded: (recording: Recording) => void;
  onDenied: () => void;
}) {
  const recorder = useAudioRecorder(SPEECH);
  /** When the recording began; null: none. */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const run = useRef<{
    startedAt: number;
    wantsStop: boolean;
    recording: boolean;
    uri: string | null;
  } | null>(null);
  const pressed = useRef(0);

  const finish = useCallback(
    async (keep = true) => {
      const current = run.current;
      if (!current) return;
      if (!current.recording) {
        // Released before the microphone was ready.
        current.wantsStop = true;
        return;
      }
      run.current = null;
      const ms = Date.now() - current.startedAt;
      setStartedAt(null);
      try {
        await recorder.stop();
        await setAudioModeAsync({ allowsRecording: false });
        if (!recorder.uri) return;
        const file = new File(recorder.uri);
        const bytes = keep ? await file.bytes() : null;
        file.delete();
        if (!bytes || bytes.byteLength === 0) return;
        onRecorded({
          bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          seconds: Math.min(MATCH_NOTE_SECONDS_MAX, Math.max(1, Math.round(ms / 1000))),
          startedAt: current.startedAt,
        });
      } catch {
        // Interrupted by the phone (a call): there is no recording to keep.
        if (current.uri) discard(current.uri);
      }
    },
    [recorder, onRecorded],
  );

  const start = useCallback(async () => {
    if (run.current) return;
    if (!(await getRecordingPermissionsAsync()).granted) {
      // The question covers the button: the next press records.
      if (!(await requestRecordingPermissionsAsync()).granted) onDenied();
      return;
    }
    const current = {
      startedAt: Date.now(),
      wantsStop: false,
      recording: false,
      uri: null as string | null,
    };
    run.current = current;
    setStartedAt(current.startedAt);
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      current.uri = recorder.uri;
      recorder.record();
      current.recording = true;
      current.startedAt = Date.now();
      setStartedAt(current.startedAt);
      if (current.wantsStop) await finish();
    } catch {
      run.current = null;
      setStartedAt(null);
    }
  }, [recorder, finish, onDenied]);

  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);
  // Leaving the screen ends the recording; what was said is not kept.
  useEffect(
    () => () => {
      const uri = run.current?.uri;
      run.current = null;
      if (uri) discard(uri);
    },
    [],
  );
  // A minute is the longest.
  useEffect(() => {
    if (startedAt === null) return undefined;
    const timer = setTimeout(
      () => void finishRef.current(),
      startedAt + MATCH_NOTE_SECONDS_MAX * 1000 - 200 - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [startedAt]);

  return {
    startedAt,
    pressIn: () => {
      pressed.current = Date.now();
      if (run.current) {
        pressed.current = 0;
        void finish();
      } else void start();
    },
    pressOut: () => {
      if (pressed.current > 0 && Date.now() - pressed.current >= TAP_MS) void finish();
    },
    /** A screen reader's activation, which has no holding. */
    toggle: () => void (run.current ? finish() : start()),
  };
}

let playing: { stop: () => void } | null = null;

/** Plays a recording once, stopping the one before; its file is gone afterwards. */
export function playNote(id: string, source: { bytes: ArrayBuffer } | { url: string }): void {
  playing?.stop();
  let file: File | null = null;
  let uri: string;
  if ("bytes" in source) {
    file = recordingFile(`play-${id}`, source.bytes);
    uri = file.uri;
  } else uri = source.url;
  const player = createAudioPlayer({ uri });
  const current = {
    stop: () => {
      if (playing !== current) return;
      playing = null;
      subscription.remove();
      player.remove();
      if (file?.exists) file.delete();
    },
  };
  const subscription = player.addListener("playbackStatusUpdate", (status) => {
    if (status.didJustFinish) current.stop();
  });
  playing = current;
  void setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
  player.play();
}
export const stopPlaying = (): void => playing?.stop();
