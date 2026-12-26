// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The editor's two questions (P3.28, ADR 0088): where a link leads, and which
// picture. They stand outside the form in the page, so that nothing in them
// is sent with it, counts as a change in it or sends it.

import { safeHref } from "@laganda/shared/markdown";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { EditorPictures, EditorTexts } from "./types.ts";
import { describePicture, isFull, knownPicture, knownPictures, uploadPicture } from "./uploaded.ts";

const input = "mt-1 w-full rounded-md border border-border bg-bg px-3 py-2";
const primary = "min-h-11 rounded-md bg-accent px-4 text-sm text-accent-fg disabled:opacity-60";
const secondary = "min-h-11 rounded-md border border-border px-3 text-sm hover:bg-surface";

function Dialog({
  title,
  testId,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  // React tells the components around it, not the elements around it.
  const own = (event: { stopPropagation(): void }) => event.stopPropagation();
  return createPortal(
    <dialog
      ref={dialog}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border bg-raised p-4 text-fg backdrop:bg-black/40"
      aria-labelledby={heading}
      data-testid={testId}
      onInput={own}
      onChange={own}
      onClick={own}
      onKeyDown={own}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        className="space-y-3"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          event.stopPropagation();
          onSubmit();
        }}
      >
        <h2 id={heading} className="font-semibold">
          {title}
        </h2>
        {children}
      </form>
    </dialog>,
    document.body,
  );
}

const Problem = ({ children }: { children: string | null }) => (
  <p role="alert" className="text-sm text-protected empty:hidden">
    {children}
  </p>
);

/** What was typed as an address a text can have: "example.org" and "a@example.org" too. */
export function linkAddress(typed: string): string | null {
  const text = typed.trim();
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(text)) return safeHref(`mailto:${text}`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+\.[^:/]+:\d+(\/|$)/.test(text))
    return safeHref(text.replace(/^http:\/\//i, "https://"));
  return /^[^\s/]+\.[^\s/]+/.test(text) ? safeHref(`https://${text}`) : null;
}

export function LinkDialog({
  link,
  texts,
  onClose,
  onDone,
}: {
  link: { href: string; text: string };
  texts: EditorTexts;
  onClose: () => void;
  onDone: (href: string | null, text: string) => void;
}) {
  const [address, setAddress] = useState(link.href.replace(/^mailto:/, ""));
  const [words, setWords] = useState(link.text);
  const [wrong, setWrong] = useState(false);
  return (
    <Dialog
      title={texts.link}
      testId="editor-link-dialog"
      onClose={onClose}
      onSubmit={() => {
        const href = linkAddress(address);
        if (href) onDone(href, words.trim() || address.trim());
        else setWrong(true);
      }}
    >
      <label className="block text-sm">
        {texts.linkAddress}
        <input
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          inputMode="url"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          autoFocus
          aria-invalid={wrong || undefined}
          className={input}
          data-testid="editor-link-address"
        />
      </label>
      <label className="block text-sm">
        {texts.linkText}
        <input
          value={words}
          onChange={(event) => setWords(event.target.value)}
          maxLength={300}
          className={input}
          data-testid="editor-link-text"
        />
      </label>
      <Problem>{wrong ? texts.linkWrong : null}</Problem>
      <div className="flex flex-wrap justify-end gap-2">
        {link.href ? (
          <button
            type="button"
            className={`${secondary} mr-auto`}
            onClick={() => onDone(null, "")}
            data-testid="editor-link-remove"
          >
            {texts.linkRemove}
          </button>
        ) : null}
        <button type="button" className={secondary} onClick={onClose}>
          {texts.cancel}
        </button>
        <button type="submit" className={primary} data-testid="editor-link-done">
          {texts.done}
        </button>
      </div>
    </Dialog>
  );
}

export function PictureDialog({
  config,
  texts,
  form,
  chosen,
  file: given,
  onClose,
  onDone,
}: {
  config: EditorPictures;
  texts: EditorTexts;
  form: HTMLFormElement | null;
  /** The picture in the text whose description is changed. */
  chosen: { id: string; alt: string } | null;
  /** An image that was pasted or dropped. */
  file: File | null;
  onClose: () => void;
  onDone: (picture: { id: string; alt: string } | null) => void;
}) {
  const [id, setId] = useState(chosen?.id ?? null);
  const [alt, setAlt] = useState(chosen?.alt ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useRef<ReturnType<typeof uploadPicture> | null>(null);
  const [busy, setBusy] = useState(false);
  const closed = useRef(false);
  const chooser = useRef<HTMLInputElement | null>(null);

  const say = (code: string) => {
    upload.current = null;
    setFile(null);
    setBusy(false);
    if (chooser.current) chooser.current.value = "";
    const text = texts.pictureErrors[code] ?? texts.pictureErrors.picture_upload_failed!;
    setError(text.replace("{max}", String(config.max)));
  };
  /** The upload begins at once, while the picture is described. */
  const take = (image: File) => {
    setError(null);
    if (isFull(config, form)) return say("pictures_full");
    const csrf = (form?.elements.namedItem("csrf") as HTMLInputElement | null)?.value ?? "";
    setId(null);
    setFile(image);
    const sent = uploadPicture(config, csrf, image);
    upload.current = sent;
    void sent.then((answer) => {
      if (upload.current === sent && !closed.current && "error" in answer) say(answer.error);
    });
  };
  useEffect(() => {
    closed.current = false;
    if (given) take(given);
    return () => {
      closed.current = true;
    };
    // Once, for the image it was opened with.
  }, [given]);

  const done = async () => {
    const words = alt.replace(/\s+/g, " ").trim();
    let picture = id;
    if (upload.current) {
      setBusy(true);
      const answer = await upload.current;
      if (closed.current || "error" in answer) return;
      picture = answer.id;
    }
    if (!picture) return setError(texts.pictureNone);
    describePicture(config, picture, words);
    onDone({ id: picture, alt: words });
  };

  const known = chosen ? [] : knownPictures(config).filter((p) => p.src);
  const shown = chosen ? knownPicture(config, chosen.id)?.src : null;
  return (
    <Dialog
      title={texts.picture}
      testId="editor-picture-dialog"
      onClose={onClose}
      onSubmit={() => void done()}
    >
      {chosen ? (
        shown ? (
          <img src={shown} alt="" className="max-h-40 rounded border border-border" />
        ) : null
      ) : (
        <>
          <label className="block text-sm">
            {texts.pictureChoose}
            <input
              ref={chooser}
              type="file"
              accept={config.types.join(",")}
              className="mt-1 block text-sm"
              onChange={(event) => {
                const [image] = Array.from(event.target.files ?? []);
                if (image) take(image);
              }}
              data-testid="editor-picture-file"
            />
          </label>
          {file && file === given ? <p className="text-sm">{file.name || texts.picture}</p> : null}
          <p className="text-xs text-muted">{`${texts.pictureHelp} ${config.rule}`}</p>
          {known.length > 0 ? (
            <fieldset>
              <legend className="text-sm">{texts.pictureKnown}</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {known.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={id === p.id}
                    aria-label={p.alt || texts.pictureNumber.replace("{number}", String(i + 1))}
                    onClick={() => {
                      upload.current = null;
                      setFile(null);
                      setError(null);
                      if (chooser.current) chooser.current.value = "";
                      setId(p.id);
                      setAlt(p.alt);
                    }}
                    className={`rounded-md border-2 p-0.5 ${id === p.id ? "border-accent" : "border-border"}`}
                    data-testid="editor-picture-known"
                  >
                    <img src={p.src!} alt="" className="h-16 w-20 rounded object-contain" />
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
        </>
      )}
      <label className="block text-sm">
        {texts.alt}
        <input
          value={alt}
          onChange={(event) => setAlt(event.target.value)}
          maxLength={300}
          className={input}
          data-testid="editor-picture-alt"
        />
      </label>
      <Problem>{error}</Problem>
      <div className="flex flex-wrap justify-end gap-2">
        {chosen ? (
          <button
            type="button"
            className={`${secondary} mr-auto`}
            onClick={() => onDone(null)}
            data-testid="editor-picture-remove"
          >
            {texts.pictureRemove}
          </button>
        ) : null}
        <button type="button" className={secondary} onClick={onClose}>
          {texts.cancel}
        </button>
        <button type="submit" className={primary} disabled={busy} data-testid="editor-picture-done">
          {busy ? texts.uploading : chosen ? texts.done : texts.insert}
        </button>
      </div>
    </Dialog>
  );
}
