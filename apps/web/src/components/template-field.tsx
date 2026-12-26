// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The template editor of automations (P3.18): one text per language, the
// trigger's variables inserted from a menu at the cursor, and the text as
// it would read beside it, with example values filled in. Without
// JavaScript it is a plain text field per language (the variables written
// by hand). The server translates every label (docs/performance.md).
import { openerClass, secondaryButtonClass } from "@laganda/ui/look";
import { useRef, useState } from "react";

export interface TemplateFieldTexts {
  insert: string;
  preview: string;
  languages: Record<string, string>;
  variables: { name: string; label: string; example: string }[];
}

export function TemplateField({
  name,
  values,
  multiline,
  maxLength,
  texts,
  testId,
}: {
  /** Fields are `${name}.sv`, `${name}.en`, `${name}.nb`. */
  name: string;
  values: Record<string, string>;
  multiline: boolean;
  maxLength: number;
  texts: TemplateFieldTexts;
  testId?: string;
}) {
  const locales = Object.keys(texts.languages);
  const [current, setCurrent] = useState<Record<string, string>>(values);
  const [focused, setFocused] = useState(locales[0] ?? "sv");
  const refs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});

  const insert = (variable: string) => {
    const field = refs.current[focused];
    if (!field) return;
    const token = `{${variable}}`;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const next = field.value.slice(0, start) + token + field.value.slice(end);
    field.value = next;
    setCurrent((c) => ({ ...c, [focused]: next }));
    field.focus();
    field.setSelectionRange(start + token.length, start + token.length);
  };
  const fill = (text: string) =>
    texts.variables.reduce((out, v) => out.replaceAll(`{${v.name}}`, v.example), text);

  return (
    <div className="space-y-2" data-testid={testId}>
      {texts.variables.length > 0 ? (
        <details className="text-sm">
          <summary className={openerClass}>{texts.insert}</summary>
          <ul className="mt-1 flex flex-wrap gap-2">
            {texts.variables.map((v) => (
              <li key={v.name}>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => insert(v.name)}
                  data-testid={`insert-${v.name}`}
                >
                  {v.label}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          {locales.map((l) => {
            const common = {
              name: `${name}.${l}`,
              defaultValue: values[l] ?? "",
              maxLength,
              lang: l,
              className: "w-full rounded-md border border-border bg-bg px-3 py-2",
              onFocus: () => setFocused(l),
              onChange: (e: { target: { value: string } }) =>
                setCurrent((c) => ({ ...c, [l]: e.target.value })),
              "data-testid": testId ? `${testId}-${l}` : undefined,
            };
            return (
              <label key={l} className="block space-y-1">
                <span className="block text-xs text-muted">{texts.languages[l]}</span>
                {multiline ? (
                  <textarea
                    {...common}
                    rows={5}
                    ref={(el) => {
                      refs.current[l] = el;
                    }}
                  />
                ) : (
                  <input
                    {...common}
                    ref={(el) => {
                      refs.current[l] = el;
                    }}
                  />
                )}
              </label>
            );
          })}
        </div>
        <div className="space-y-2 rounded-md bg-surface p-3 text-sm" aria-live="polite">
          <p className="text-xs font-medium text-muted">{texts.preview}</p>
          {locales
            .filter((l) => (current[l] ?? "").trim() !== "")
            .map((l) => (
              <div key={l} lang={l}>
                <p className="text-xs text-muted">{texts.languages[l]}</p>
                <p
                  className="whitespace-pre-wrap"
                  data-testid={testId ? `${testId}-preview-${l}` : undefined}
                >
                  {fill(current[l] ?? "")}
                </p>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
