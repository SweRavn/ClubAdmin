// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Attendance saved tap by tap (P3.33, ADR 0055): a mark shows at once, is
// sent in the background in the order it was tapped (attendance-queue.ts),
// and goes back with a message by the person if it is not saved. A link that
// is followed meanwhile waits for it, and what is left is sent when the page
// is closed. The server writes the whole form, so without JavaScript it is a
// form with a save button, which this code hides.
import type { ATTENDANCE_STATUSES } from "@laganda/shared";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { AttendanceQueue, type Mark } from "./attendance-queue.ts";
import { clearFailure, failedAt } from "./failed-at.ts";
import { useUnsavedGuard } from "./unsaved-guard.tsx";

/** Written out, not imported: the shared package is not for the browser. */
const PRESENT = "present" satisfies (typeof ATTENDANCE_STATUSES)[number];
/** After the last tap: the page's hints and guests are read again. */
const REFRESH_MS = 1500;
const MARK = "mark.";

const radios = (form: HTMLFormElement, personId?: string) =>
  Array.from(form.elements).filter(
    (e): e is HTMLInputElement =>
      e instanceof HTMLInputElement &&
      e.type === "radio" &&
      (personId === undefined ? e.name.startsWith(MARK) : e.name === MARK + personId),
  );
const show = (form: HTMLFormElement, personId: string, status: string | null) => {
  for (const radio of radios(form, personId)) radio.checked = radio.value === status;
};

export function AttendanceForm({
  csrf,
  back,
  activityId,
  notSaved,
  severalNotSaved,
  children,
}: {
  csrf: string;
  back: string;
  activityId: string;
  /** Said by the person whose mark was not saved. */
  notSaved: string;
  /** Said by the first of them when it was several. */
  severalNotSaved: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const formRef = useRef<HTMLFormElement | null>(null);
  const queue = useRef<AttendanceQueue | null>(null);
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** "Done", pressed while marks are on their way: sent after them. */
  const done = useRef<HTMLElement | null>(null);
  const finishing = useRef(false);
  const [ready, setReady] = useState(false);
  const { onSending, onSaved, onFailed, release } = useUnsavedGuard({
    formRef,
    enabled: false,
    draftKey: null,
    question: "",
  });

  /** Posts to the same action as the form; where it says to go, or null when it was not reached. */
  const post = async (fields: readonly (readonly [string, string])[]): Promise<URL | null> => {
    const body = new FormData();
    for (const [name, value] of [
      ["csrf", csrf],
      ["back", back],
      ["activityId", activityId],
      ...fields,
    ] as const) {
      body.set(name, value);
    }
    try {
      const res = await fetch("/actions/record-attendance", {
        method: "POST",
        body,
        headers: { "x-laganda-enhanced": "1", accept: "application/json" },
        credentials: "same-origin",
        // Goes on when the page is closed.
        keepalive: true,
      });
      const json = (await res.json()) as { redirect?: unknown };
      return res.ok && typeof json.redirect === "string"
        ? new URL(json.redirect, window.location.origin)
        : null;
    } catch {
      return null;
    }
  };
  const postMarks = (marks: readonly Mark[]) => {
    const form = formRef.current;
    return post(
      marks.flatMap(({ personId, status }) => {
        const role = form?.elements.namedItem(`role.${personId}`);
        return [
          [MARK + personId, status],
          [`role.${personId}`, role instanceof HTMLInputElement ? role.value : ""],
        ] as const;
      }),
    );
  };

  const readAgain = (target?: URL) => {
    if (refresh.current) clearTimeout(refresh.current);
    const read = () => {
      if (target) router.replace(`${target.pathname}${target.search}`, { scroll: false });
      router.refresh();
    };
    if (target) read();
    else refresh.current = setTimeout(read, REFRESH_MS);
  };

  const start = (form: HTMLFormElement) => {
    /** The page the last failure answered with: it says why. */
    let why: URL | null = null;
    return new AttendanceQueue({
      send: async (marks) => {
        const target = await postMarks(marks);
        if (target && target.pathname !== pathname) {
          // The session is gone: nothing more can be saved here.
          release();
          window.location.assign(target.toString());
        }
        const ok = target !== null && !target.searchParams.has("error");
        if (!ok) why = target;
        return ok;
      },
      onUndo: (undone) => {
        for (const { personId, status } of undone) {
          const before = radios(form, personId).find((r) => r.defaultChecked)?.value;
          show(form, personId, status ?? before ?? null);
        }
        const first = undone[0] && radios(form, undone[0].personId)[0];
        // Refused, not only unreached: the page says why, by the person.
        failedAt(
          form,
          first?.closest<HTMLElement>("[role='radiogroup']") ?? null,
          why ? undefined : undone.length > 1 ? severalNotSaved : notSaved,
        );
      },
      onIdle: (failed) => {
        const pressed = done.current;
        done.current = null;
        if (failed) {
          onFailed();
          if (why?.pathname === pathname) readAgain(why);
          why = null;
          return;
        }
        const next = onSaved();
        if (typeof next === "function") return next();
        if (next) return window.location.assign(next);
        clearFailure();
        if (pressed) return formRef.current?.requestSubmit(pressed);
        readAgain(window.location.search ? new URL(back, window.location.origin) : undefined);
      },
    });
  };

  const save = (marks: readonly Mark[]) => {
    if (marks.length === 0) return;
    if (refresh.current) clearTimeout(refresh.current);
    onSending();
    queue.current?.add(marks);
  };

  useEffect(() => {
    const form = formRef.current;
    if (!form || queue.current) return;
    form.dataset.ready = "true";
    queue.current = start(form);
    setReady(true);
    // Tapped before this code had started.
    save(
      radios(form)
        .filter((r) => r.checked && !r.defaultChecked)
        .map((r) => ({ personId: r.name.slice(MARK.length), status: r.value })),
    );
    const held = window.lagandaHeld;
    if (held?.has(form)) {
      const submitter = held.get(form) ?? null;
      held.delete(form);
      form.requestSubmit(submitter?.isConnected ? submitter : null);
    }
  });
  // What has not been sent is sent when the page is closed.
  useEffect(() => {
    const onHide = () => {
      const left = queue.current?.takeWaiting() ?? [];
      if (left.length > 0) void postMarks(left);
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  });
  useEffect(
    () => () => {
      if (refresh.current) clearTimeout(refresh.current);
    },
    [],
  );

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (button?.getAttribute("name") === "everyone") {
      const marks = new FormData(form)
        .getAll("saidYes")
        .filter((id): id is string => typeof id === "string")
        .filter((id) => !radios(form, id).some((r) => r.checked))
        .map((personId) => ({ personId, status: PRESENT }));
      for (const { personId, status } of marks) show(form, personId, status);
      return save(marks);
    }
    const finish = button?.getAttribute("name") === "done";
    if (finish) {
      if (finishing.current) return;
      if (queue.current?.busy) {
        done.current = button;
        return;
      }
      finishing.current = true;
    }
    const guest = form.elements.namedItem("guestId") as HTMLSelectElement | null;
    if (!finish && !guest?.value) return;
    void post([finish ? ["done", "1"] : ["guestId", guest!.value]]).then((target) => {
      finishing.current = false;
      if (target && target.pathname !== pathname) return window.location.assign(target.toString());
      if (!target || target.searchParams.has("error")) {
        failedAt(form, button, target ? undefined : notSaved);
      } else if (!finish) {
        guest!.value = "";
        target = new URL(back, window.location.origin);
      }
      if (target) readAgain(target);
    });
  };

  return (
    <form
      ref={formRef}
      method="post"
      action="/actions/record-attendance"
      autoComplete="off"
      className="space-y-6"
      data-testid="attendance-form"
      data-enhanced="true"
      data-tapped={ready || undefined}
      onSubmit={onSubmit}
      onChange={(event) => {
        const radio = event.target as unknown;
        if (radio instanceof HTMLInputElement && radio.name.startsWith(MARK)) {
          save([{ personId: radio.name.slice(MARK.length), status: radio.value }]);
        }
      }}
    >
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="activityId" value={activityId} />
      {children}
    </form>
  );
}
