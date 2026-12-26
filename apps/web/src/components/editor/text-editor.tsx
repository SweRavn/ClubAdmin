// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A text field with formatting (P3.28, ADR 0088): the textarea of the form,
// and the editor that takes its place once it has been fetched. The textarea
// stays the form's field, so the form works the same with and without the
// editor. Without JavaScript, or when the editor cannot be fetched, it is
// written in as it is, with a line on how.
//
// This file is in the page's initial JavaScript (150 KB per page, ADR 0027),
// so it holds only that and the room for the toolbar; the rest is runtime.ts.

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type * as Runtime from "./runtime.ts";
import type { Shared, Words } from "./types.ts";

const EditorContext = createContext<Shared | null>(null);

/** What the texts of a form share: the language, and the pictures they can have. */
export function EditorProvider({ children, ...shared }: Shared & { children: ReactNode }) {
  return <EditorContext value={shared}>{children}</EditorContext>;
}

type Loaded = typeof Runtime & { words: Words };
let runtime: Loaded | null = null;
let coming: Promise<Loaded> | null = null;
/** Once for all fields of the page; a field tried later asks again if it failed. */
const fetchEditor = (locale: string): Promise<Loaded> =>
  (coming ??= (async () => {
    const code = await import("./runtime.ts");
    return (runtime = { ...code, words: await code.wordsIn(locale) });
  })().catch((error: unknown) => {
    coming = null;
    throw error;
  }));

/** The toolbar's room, so that nothing moves when it comes: its buttons, without their faces. */
function Room({ headings, buttons }: { headings: readonly string[]; buttons: number }) {
  const button = "min-h-11 min-w-11 sm:min-h-9 sm:min-w-9";
  return (
    <div
      aria-hidden="true"
      className="needs-script invisible flex flex-wrap items-center border-b border-border"
    >
      {headings.map((text) => (
        <span key={text} className={`${button} px-2`}>
          {text}
        </span>
      ))}
      {Array.from({ length: buttons }, (_, i) => (
        <span key={i} className={button} />
      ))}
      <span className={`${button} ml-auto`} />
    </div>
  );
}

export function TextEditor({
  name,
  label,
  rows,
  maxLength,
  defaultValue,
  required = false,
  headings = false,
  pictures = false,
  settings = false,
  load = "page",
  className,
}: {
  name: string;
  label: string;
  rows: number;
  maxLength: number;
  defaultValue: string;
  required?: boolean;
  headings?: boolean;
  /** The text can have the form's pictures (EditorProvider's). */
  pictures?: boolean;
  settings?: boolean;
  /** `page`: a page for writing. `focus`: only when the field is used. */
  load?: "page" | "focus";
  className: string;
}) {
  const all = useContext(EditorContext);
  if (!all) throw new Error("EditorProvider missing");
  const shared = pictures ? all : { ...all, pictures: null };
  const id = useId();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const [state, setState] = useState<"plain" | "on" | "failed">("plain");
  // Fetched before (the form's fields are made anew when it is saved): at once.
  const [Editor, setEditor] = useState(load === "page" ? runtime : null);
  const [textarea, setTextarea] = useState<HTMLTextAreaElement | null>(null);

  const start = async () => {
    try {
      setEditor(await fetchEditor(shared.locale));
    } catch {
      setState("failed");
    }
  };
  useEffect(() => {
    if (load === "page" || document.activeElement === area.current) void start();
  }, []);
  useLayoutEffect(() => setTextarea(area.current), []);

  const on = state === "on";
  return (
    <div className="text-sm" data-testid={`editor-${name}`} data-editor={state}>
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <div className="ca-editor relative mt-1 rounded-md border border-border bg-bg">
        {Editor && textarea ? (
          <Editor.EditorSurface
            id={id}
            name={name}
            label={label}
            textarea={textarea}
            shared={shared}
            words={Editor.words}
            headings={headings}
            settings={settings}
            onReady={() => setState("on")}
          />
        ) : load === "page" && state !== "failed" ? (
          <Room headings={headings ? shared.headings : []} buttons={shared.pictures ? 8 : 7} />
        ) : null}
        <textarea
          ref={area}
          id={id}
          name={name}
          rows={rows}
          maxLength={maxLength}
          required={required}
          defaultValue={defaultValue}
          className={on ? "sr-only" : `${className} block border-0`}
          tabIndex={on ? -1 : undefined}
          aria-hidden={on || undefined}
          aria-describedby={state === "failed" ? `${id}-hint` : undefined}
          onFocus={on ? undefined : () => void start()}
        />
      </div>
      {state === "failed" ? (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {shared.hint}
        </p>
      ) : null}
    </div>
  );
}
