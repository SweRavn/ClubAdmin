// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The editor over a field's textarea (P3.28, ADR 0088): the toolbar, the text
// and the dialogs. Fetched when it is used (runtime.ts).

import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { EmojiPicker } from "../emoji-picker.tsx";
import { LinkDialog, PictureDialog } from "./dialogs.tsx";
import { createEditor, type EditorHandle, type EditorStatus, type Tool } from "./editor.ts";
import type { Shared, Words } from "./types.ts";
import { knownPicture } from "./uploaded.ts";

const icon = (path: string) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="mx-auto h-5 w-5 fill-none stroke-current stroke-2"
  >
    <path d={path} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const ICONS = {
  bullets: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  numbers: "M10 6h10M10 12h10M10 18h10M4 4l1.5-.5V8M3.5 15a1.5 1.5 0 1 1 2.6 1L3.5 20h3",
  link: "M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7L12 17.7",
  picture: "M4 5h16v14H4zM4 16l4.5-4.5 4 4L16 12l4 4M15.5 8.5h.01",
  undo: "M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3",
  redo: "m16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h3",
};

export function EditorSurface({
  id,
  name,
  label,
  textarea,
  shared,
  words,
  headings,
  settings,
  onReady,
}: {
  /** The textarea's; its label's is `<id>-label`. */
  id: string;
  name: string;
  label: string;
  textarea: HTMLTextAreaElement;
  /** With the pictures that this text can have. */
  shared: Shared;
  words: Words;
  headings: boolean;
  settings: boolean;
  onReady: () => void;
}) {
  const { texts, emoji } = words;
  const { pictures: own } = shared;
  const place = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const editor = useRef<EditorHandle | null>(null);
  const [status, setStatus] = useState<EditorStatus>({ pressed: {}, disabled: {} });
  const [tooLong, setTooLong] = useState(false);
  const [asked, setAsked] = useState<
    | { what: "link"; link: { href: string; text: string } }
    | { what: "picture"; chosen: { id: string; alt: string } | null; file: File | null }
    | null
  >(null);
  const busy = useRef(false);
  /** The toolbar is one stop for the Tab key: this button. */
  const [stop, setStop] = useState(0);

  const ask = (what: NonNullable<typeof asked>) => {
    busy.current = true;
    setAsked(what);
  };
  const answered = () => setAsked(null);
  // When the dialog is gone: nothing behind an open one can have the focus.
  useEffect(() => {
    if (asked || !busy.current) return;
    editor.current?.focus();
    busy.current = false;
  }, [asked]);
  const askLink = () => {
    const link = editor.current?.link();
    if (link) ask({ what: "link", link });
  };

  useLayoutEffect(() => {
    const home = place.current!;
    // As high as the field was: nothing moves.
    home.style.minHeight = `${textarea.offsetHeight}px`;
    editor.current = createEditor({
      textarea,
      place: home,
      options: { headings, pictures: own !== null, settings },
      labelId: `${id}-label`,
      noAlt: texts.altMissing,
      imageOf: (picture) => (own ? knownPicture(own, picture) : undefined),
      onStatus: setStatus,
      onWritten: () => setTooLong(false),
      onImage: (file) => ask({ what: "picture", chosen: null, file }),
      onLink: askLink,
      onTooLong: () => setTooLong(true),
      isBusy: () => busy.current,
    });
    onReady();
    return () => editor.current?.destroy();
    // The field is made once; its settings do not change.
  }, []);

  const use = (tool: Tool) => () => editor.current?.run(tool);
  const buttons: {
    key: Tool | "link" | "picture";
    label: string;
    face: ReactNode;
    keys?: string;
    toggles?: boolean;
    act: () => void;
  }[] = [
    ...(headings
      ? (["heading", "subheading"] as const).map((key) => ({
          key,
          label: texts[key],
          face: <span className="px-2 text-sm">{texts[key]}</span>,
          toggles: true,
          act: use(key),
        }))
      : []),
    {
      key: "strong",
      label: texts.strong,
      face: <strong aria-hidden="true">{texts.strongSign}</strong>,
      keys: "Control+B",
      toggles: true,
      act: use("strong"),
    },
    {
      key: "em",
      label: texts.em,
      face: (
        <em aria-hidden="true" className="font-serif">
          {texts.emSign}
        </em>
      ),
      keys: "Control+I",
      toggles: true,
      act: use("em"),
    },
    ...(["bullets", "numbers"] as const).map((key) => ({
      key,
      label: texts[key],
      face: icon(ICONS[key]),
      toggles: true,
      act: use(key),
    })),
    {
      key: "link",
      label: texts.link,
      face: icon(ICONS.link),
      keys: "Control+K",
      toggles: true,
      act: askLink,
    },
    ...(own
      ? [
          {
            key: "picture" as const,
            label: texts.picture,
            face: icon(ICONS.picture),
            act: () =>
              ask({ what: "picture", chosen: editor.current?.picture() ?? null, file: null }),
          },
        ]
      : []),
    ...(["undo", "redo"] as const).map((key) => ({
      key,
      label: texts[key],
      face: icon(ICONS[key]),
      keys: key === "undo" ? "Control+Z" : "Control+Y",
      act: use(key),
    })),
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = Array.from(
      bar.current?.querySelectorAll<HTMLButtonElement>("button[data-tool], [data-tool] button") ??
        [],
    );
    const at = all.indexOf(event.target as HTMLButtonElement);
    if (at < 0 || at > buttons.length) return;
    const to = {
      ArrowRight: (at + 1) % (buttons.length + 1),
      ArrowLeft: (at + buttons.length) % (buttons.length + 1),
      Home: 0,
      End: buttons.length,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setStop(to);
    all[to]?.focus();
  };

  return (
    <>
      <div
        ref={bar}
        role="toolbar"
        aria-label={texts.toolbar.replace("{field}", label)}
        aria-controls={`${id}-text`}
        className="flex flex-wrap items-center border-b border-border"
        onKeyDown={onKeyDown}
        // The text keeps its focus and what is chosen in it.
        onMouseDown={(event) => {
          if ((event.target as Element).closest("button[data-tool]")) event.preventDefault();
        }}
      >
        {buttons.map((b, i) => {
          const pressed = Boolean(status.pressed[b.key]);
          const off = b.key !== "picture" && status.disabled[b.key];
          return (
            <button
              key={b.key}
              type="button"
              data-tool={b.key}
              data-testid={`editor-${name}-${b.key}`}
              aria-label={b.label}
              title={b.label}
              aria-keyshortcuts={b.keys}
              aria-pressed={b.toggles ? pressed : undefined}
              aria-disabled={off || undefined}
              tabIndex={i === stop ? 0 : -1}
              onFocus={() => setStop(i)}
              onClick={off ? undefined : b.act}
              className={`min-h-11 min-w-11 rounded-md hover:bg-surface aria-disabled:opacity-40 sm:min-h-9 sm:min-w-9 ${pressed ? "bg-accent-soft" : ""}`}
            >
              {b.face}
            </button>
          );
        })}
        {/* What is typed in the panel's search is not a change in the form. */}
        <span
          data-tool="emoji"
          className="ml-auto inline-block"
          onInput={(event) => event.stopPropagation()}
          onChange={(event) => event.stopPropagation()}
        >
          <EmojiPicker
            texts={emoji}
            locale={shared.locale}
            testId={`editor-${name}-emoji`}
            tabIndex={stop === buttons.length ? 0 : -1}
            onPick={(emoji) => editor.current?.type(emoji)}
          />
        </span>
      </div>
      <div ref={place} id={`${id}-text`} className="max-h-[70vh] overflow-y-auto" />
      <p
        role="alert"
        className="px-3 pb-2 text-protected empty:hidden"
        data-testid={`editor-${name}-status`}
      >
        {tooLong ? texts.tooLong.replace("{max}", String(textarea.maxLength)) : null}
      </p>
      {asked ? (
        asked.what === "link" ? (
          <LinkDialog
            link={asked.link}
            texts={texts}
            onClose={answered}
            onDone={(href, text) => {
              editor.current?.setLink(href, text);
              answered();
            }}
          />
        ) : own ? (
          <PictureDialog
            config={own}
            texts={texts}
            form={textarea.form}
            chosen={asked.chosen}
            file={asked.file}
            onClose={answered}
            onDone={(picture) => {
              editor.current?.setPicture(picture);
              answered();
            }}
          />
        ) : null
      ) : null}
    </>
  );
}
