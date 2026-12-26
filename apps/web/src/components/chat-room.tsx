// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A chat in the browser (P2.1): the messages, sending (with a client-chosen
// UUIDv7 so a resend after a network error is safe), editing, deleting
// (hidden, never removed: ADR 0047), reactions, read receipts and "is
// typing". New messages arrive over the API's WebSocket: a ticket from the
// BFF, then events with IDs only; the content is fetched through the BFF,
// where the API's policies and presenter apply. Texts come translated from
// the server (no i18n runtime in the browser).

import type { ChatMessage, ChatPerson, RealtimeServerEvent } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { buttonClass, quietButtonClass } from "@laganda/ui/look";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  ApiRefusal,
  isTemporary,
  type OutgoingMessage,
  retryDelayMs,
  SEND_TIMEOUT_MS,
} from "./chat-outbox.ts";
import { EmojiPicker, type EmojiTexts } from "./emoji-picker.tsx";
import { sameOriginRealtimeUrl } from "./realtime-url.ts";

export interface ChatRoomTexts {
  placeholder: string;
  send: string;
  sending: string;
  /** Waiting to be sent again by itself. */
  failed: string;
  /** Refused: sent again only with the button. */
  refused: string;
  retry: string;
  edited: string;
  hiddenBySender: string;
  hiddenByModerator: string;
  reply: string;
  replyingTo: string;
  cancel: string;
  edit: string;
  save: string;
  delete: string;
  deleteConfirm: string;
  versions: string;
  typing: string;
  offline: string;
  /** The technical reason under the banner: "{reason}". */
  offlineReason: string;
  /** The emoji panel (P2.7b). */
  emoji: EmojiTexts;
  /** The button that adds another reaction. */
  addReaction: string;
  loadOlder: string;
  readBy: string;
  someone: string;
  protectedPerson: string;
  formerMember: string;
  noMessages: string;
  system: Record<string, string>;
  /** Child safety (P2.1 part B). */
  report: string;
  reportTitle: string;
  reportReasons: Record<string, string>;
  reportSend: string;
  reportSent: string;
  moderate: string;
  moderateConfirm: string;
  muted: string;
}

interface Props {
  clubId: string;
  chatId: string;
  meId: string;
  csrf: string;
  /**
   * The real-time connection is the logged-in person's own (ADR 0047 rule 6):
   * false while viewing as a ward, when the chat is polled instead.
   */
  live: boolean;
  canPost: boolean;
  /** The viewer manages the chat: may hide others' messages (rule 11). */
  canModerate: boolean;
  /** Newest first, as the API pages them. */
  initial: ChatMessage[];
  initialCursor: string | null;
  /** Names of the people the viewer may see, by ID (members and authors). */
  names: Record<string, string>;
  /** Each member's last read message (read receipts). */
  readPointers: Record<string, string | null>;
  locale: string;
  timeZone: string;
  texts: ChatRoomTexts;
}

/** How long the connection may be down before the banner shows. */
const OFFLINE_GRACE_MS = 5_000;
/** How often the chat is fetched again without a connection of one's own. */
const POLL_MS = 15_000;

const REACTIONS = ["👍", "❤️", "😂", "🎉", "😮"];

/** A UUIDv7 (time-ordered): the message's ID chosen by the client. */
function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The UUID just below `id`, so `after` returns the message itself first. */
function precedingId(id: string): string {
  const value = BigInt(`0x${id.replace(/-/g, "")}`) - 1n;
  const out = value.toString(16).padStart(32, "0");
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}-${out.slice(16, 20)}-${out.slice(20)}`;
}

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

export function ChatRoom(props: Props) {
  const { clubId, chatId, meId, csrf, texts } = props;
  const base = `/api/v1/clubs/${clubId}/chats/${chatId}`;
  // Oldest first on screen.
  const [messages, setMessages] = useState<ChatMessage[]>(() => [...props.initial].reverse());
  const [cursor, setCursor] = useState(props.initialCursor);
  const [pending, setPending] = useState<OutgoingMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [reads, setReads] = useState(props.readPointers);
  // Shown only when the connection has been down for a while (P2.7b).
  const [offline, setOffline] = useState(false);
  /** Why the last attempt failed (no personal data): shown in the banner. */
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  /** Counts the connections opened: waiting messages are resent on each. */
  const [connected, setConnected] = useState(0);
  const [versions, setVersions] = useState<Record<string, { body: string; writtenAt: string }[]>>(
    {},
  );
  const [reporting, setReporting] = useState<string | null>(null);
  const [reason, setReason] = useState("bullying");
  const [notice, setNotice] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const newest = useRef<string | null>(props.initial[0]?.id ?? null);

  const call = useCallback(
    async (path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}) => {
      const response = await fetch(path, {
        method: init.method ?? "GET",
        headers: {
          accept: "application/json",
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(init.method && init.method !== "GET" ? { "x-csrf-token": csrf } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        ...(init.timeoutMs ? { signal: AbortSignal.timeout(init.timeoutMs) } : {}),
      });
      if (!response.ok) {
        const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
        throw new ApiRefusal(response.status, problem?.detail);
      }
      return response.status === 204 ? null : ((await response.json()) as unknown);
    },
    [csrf],
  );

  const merge = useCallback((incoming: ChatMessage[]) => {
    setMessages((current) => {
      const byId = new Map(current.map((m) => [m.id, m]));
      for (const m of incoming) byId.set(m.id, m);
      return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    });
    setPending((p) => p.filter((x) => !incoming.some((m) => m.id === x.id)));
    const last = incoming.at(-1)?.id;
    if (last && (!newest.current || last > newest.current)) newest.current = last;
  }, []);

  const catchUp = useCallback(async () => {
    const after = newest.current;
    const query = after ? `?after=${after}&limit=100` : "?limit=50";
    const page = (await call(`${base}/messages${query}`)) as { items: ChatMessage[] };
    merge(after ? page.items : [...page.items].reverse());
  }, [base, call, merge]);

  const refreshOne = useCallback(
    async (messageId: string) => {
      const page = (await call(`${base}/messages?after=${precedingId(messageId)}&limit=1`)) as {
        items: ChatMessage[];
      };
      merge(page.items);
    },
    [base, call, merge],
  );

  const markRead = useCallback(() => {
    const last = newest.current;
    if (!last || document.visibilityState !== "visible") return;
    if (reads[meId] && reads[meId] >= last) return;
    setReads((r) => ({ ...r, [meId]: last }));
    void call(`${base}/read`, { method: "POST", body: { messageId: last } }).catch(() => undefined);
  }, [base, call, meId, reads]);

  // The real-time connection, reconnecting with backoff; every reconnect catches up.
  // A short drop (a reload of the API, a network change) shows no banner.
  useEffect(() => {
    if (!props.live) {
      // Viewing as a ward: no connection of one's own; the chat is fetched again.
      const poll = setInterval(() => void catchUp().catch(() => undefined), POLL_MS);
      return () => clearInterval(poll);
    }
    let closed = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const down = (reason: string) => {
      setOfflineReason(reason);
      if (closed || grace) return;
      grace = setTimeout(() => {
        if (!closed) setOffline(true);
      }, OFFLINE_GRACE_MS);
    };
    const up = () => {
      if (grace) clearTimeout(grace);
      grace = undefined;
      setOffline(false);
      setConnected((n) => n + 1);
    };
    const connect = async () => {
      try {
        const ticket = (await call("/api/v1/realtime/tickets", { method: "POST" })) as {
          url: string;
        };
        if (closed) return;
        const url = sameOriginRealtimeUrl(ticket.url, window.location);
        const ws = new WebSocket(url);
        const where = new URL(url).host;
        socket.current = ws;
        ws.onopen = () => {
          attempt = 0;
          up();
          void catchUp().catch(() => undefined);
        };
        ws.onmessage = (message) => {
          let event: RealtimeServerEvent;
          try {
            event = JSON.parse(String(message.data)) as RealtimeServerEvent;
          } catch {
            return;
          }
          if (!("chatId" in event) || event.chatId !== chatId) return;
          if (event.type === "message.created") void catchUp().catch(() => undefined);
          if (event.type === "message.updated")
            void refreshOne(event.messageId).catch(() => undefined);
          if (event.type === "chat.read")
            setReads((r) => ({ ...r, [event.personId]: event.messageId }));
          if (event.type === "typing") setTyping((t) => ({ ...t, [event.personId]: Date.now() }));
        };
        ws.onclose = (event) => {
          if (socket.current === ws) socket.current = null;
          if (closed) return;
          // 1006: closed before or without a handshake (refused, certificate, proxy).
          down(`websocket ${where} ${event.code}`);
          attempt++;
          timer = setTimeout(() => void connect(), Math.min(30_000, 1000 * 2 ** attempt));
        };
      } catch (error) {
        if (closed) return;
        down(`ticket ${error instanceof Error ? error.message : "error"}`);
        attempt++;
        timer = setTimeout(() => void connect(), Math.min(30_000, 1000 * 2 ** attempt));
      }
    };
    void connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (grace) clearTimeout(grace);
      socket.current?.close();
      socket.current = null;
    };
  }, [call, catchUp, chatId, refreshOne, props.live]);

  // Typing indicators fade after four seconds.
  useEffect(() => {
    const timer = setInterval(() => {
      setTyping((t) => {
        const now = Date.now();
        const next = Object.fromEntries(Object.entries(t).filter(([, at]) => now - at < 4000));
        return Object.keys(next).length === Object.keys(t).length ? t : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // The newest message in view inside the chat's own scroll area (P2.7c),
    // without moving the page.
    const list = scroller.current;
    if (list) list.scrollTop = list.scrollHeight;
    markRead();
  }, [messages.length, markRead]);

  useEffect(() => {
    const onVisible = () => markRead();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [markRead]);

  const nameOf = useCallback(
    (person: ChatPerson | null, id?: string | null): string => {
      if (person?.kind === "person") return personLabel(person.person);
      if (person?.kind === "former_member") return texts.formerMember;
      if (person?.kind === "protected") return texts.protectedPerson;
      return (id && props.names[id]) || texts.someone;
    },
    [props.names, texts],
  );

  /** Sends a message, or sends it again; what is in the field is left alone. */
  const deliver = async (message: OutgoingMessage) => {
    const { id, body, replyToId } = message;
    const update = (state: OutgoingMessage["state"], attempts = message.attempts) =>
      setPending((p) => p.map((x) => (x.id === id ? { ...x, state, attempts } : x)));
    update("sending");
    try {
      const sent = (await call(`${base}/messages`, {
        method: "POST",
        body: { id, body, ...(replyToId ? { replyToId } : {}) },
        timeoutMs: SEND_TIMEOUT_MS,
      })) as ChatMessage;
      merge([sent]);
    } catch (error) {
      if (error instanceof Error && error.message === "chat_muted") {
        // Muted (P2.1 part B): the message is not queued for a resend.
        setPending((p) => p.filter((x) => x.id !== id));
        setDraft((current) => current || body);
        setNotice(texts.muted);
        return;
      }
      update(isTemporary(error) ? "waiting" : "refused", message.attempts + 1);
    }
  };

  const send = (body: string) => {
    const message: OutgoingMessage = {
      id: uuidv7(),
      body,
      replyToId: replyTo?.id ?? null,
      state: "sending",
      attempts: 0,
    };
    setPending((p) => [...p, message]);
    setDraft("");
    setReplyTo(null);
    void deliver(message);
  };

  const report = async (messageId: string) => {
    await call(`${base}/reports`, { method: "POST", body: { messageId, reason } });
    setReporting(null);
    setNotice(texts.reportSent);
  };

  const react = (messageId: string, emoji: string) =>
    void call(`${base}/messages/${messageId}/reactions`, {
      method: "POST",
      body: { emoji, on: true },
    }).then((u) => merge([u as ChatMessage]));

  /** Puts an emoji at the cursor of the message field (P2.7b). */
  const insertEmoji = (emoji: string) => {
    const field = input.current;
    const start = field?.selectionStart ?? draft.length;
    const end = field?.selectionEnd ?? draft.length;
    setDraft(draft.slice(0, start) + emoji + draft.slice(end));
    requestAnimationFrame(() => {
      if (!field) return;
      field.focus();
      field.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  // What could not be sent is sent again after a pause, also while the
  // connection is up (one failed request does not close it), and at once when
  // the connection is back (same ID: never twice).
  const resend = useEffectEvent((ids: string[] | null) => {
    for (const p of pending)
      if (p.state === "waiting" && (!ids || ids.includes(p.id))) void deliver(p);
  });
  const waiting = pending.filter((p) => p.state === "waiting");
  const waitingKey = waiting.map((p) => `${p.id}:${p.attempts}`).join(" ");
  useEffect(() => {
    if (!waitingKey) return;
    const timers = waitingKey.split(" ").map((entry) => {
      const [id = "", attempts] = entry.split(":");
      return setTimeout(() => resend([id]), retryDelayMs(Number(attempts)));
    });
    return () => timers.forEach(clearTimeout);
  }, [waitingKey]);
  useEffect(() => {
    if (connected > 0) resend(null);
  }, [connected]);

  const typingNames = Object.keys(typing)
    .filter((id) => id !== meId)
    .map((id) => props.names[id] ?? texts.someone);

  const readCount = useMemo(() => {
    const counts = new Map<string, number>();
    const pointers = Object.entries(reads).filter(([id, at]) => id !== meId && at);
    for (const m of messages) {
      if (m.senderId !== meId) continue;
      counts.set(m.id, pointers.filter(([, at]) => at! >= m.id).length);
    }
    return counts;
  }, [messages, reads, meId]);

  const time = (iso: string) =>
    new Intl.DateTimeFormat(props.locale, {
      timeZone: props.timeZone,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso));

  const older = async () => {
    if (!cursor) return;
    const page = (await call(`${base}/messages?cursor=${cursor}&limit=50`)) as {
      items: ChatMessage[];
      nextCursor: string | null;
    };
    setCursor(page.nextCursor);
    setMessages((current) => [...[...page.items].reverse(), ...current]);
  };

  return (
    // As tall as its messages, at most the window below the frame, the
    // breadcrumbs and the title (P2.7c, P2.7d): the messages scroll inside and
    // the field to write in is in view at once, also in an empty chat.
    <div
      className="flex max-h-[calc(100dvh-19rem)] min-h-64 flex-col gap-3"
      data-testid="chat-room"
    >
      {notice ? (
        <p
          role="status"
          className="rounded-md bg-accent-soft px-3 py-1 text-sm"
          data-testid="chat-notice"
        >
          {notice}
        </p>
      ) : null}
      {offline ? (
        <p
          role="status"
          className="rounded-md bg-protected-soft px-3 py-1 text-sm"
          data-testid="chat-offline"
        >
          {texts.offline}
          {offlineReason ? (
            <span className="block text-xs text-muted" data-testid="chat-offline-reason">
              {fill(texts.offlineReason, { reason: offlineReason })}
            </span>
          ) : null}
        </p>
      ) : null}
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pr-1"
        data-testid="chat-scroll"
      >
        {cursor ? (
          <button
            type="button"
            onClick={() => void older()}
            className={`${quietButtonClass} self-center`}
          >
            {texts.loadOlder}
          </button>
        ) : null}
        {messages.length === 0 && pending.length === 0 ? (
          <p className="text-muted">{texts.noMessages}</p>
        ) : null}
        <ol className="flex flex-col gap-2" aria-live="polite" data-testid="chat-messages">
          {messages.map((m) => {
            if (m.kind === "system" && m.event) {
              const names = m.event.personIds.map((id) => props.names[id] ?? texts.someone);
              return (
                <li key={m.id} className="text-center text-sm text-muted" data-testid="chat-system">
                  {fill(texts.system[m.event.type] ?? "", { names: names.join(", ") })}
                </li>
              );
            }
            const mine = m.senderId === meId;
            return (
              <li
                key={m.id}
                className={`max-w-[85%] rounded-lg px-3 py-2 ${mine ? "self-end bg-accent-soft" : "self-start border border-border"}`}
                data-testid="chat-message"
              >
                <div className="flex flex-wrap items-baseline gap-2 text-xs text-muted">
                  <span className="font-semibold text-fg">{nameOf(m.sender, m.senderId)}</span>
                  <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
                  {m.editedAt ? (
                    <button
                      type="button"
                      className={quietButtonClass}
                      onClick={() =>
                        void call(`${base}/messages/${m.id}/versions`).then((v) =>
                          setVersions((all) => ({
                            ...all,
                            [m.id]: (v as { items: { body: string; writtenAt: string }[] }).items,
                          })),
                        )
                      }
                    >
                      {texts.edited}
                    </button>
                  ) : null}
                </div>
                {m.replyTo ? (
                  <blockquote className="mt-1 border-l-2 border-border pl-2 text-sm text-muted">
                    {nameOf(m.replyTo.sender)}: {m.replyTo.excerpt}
                  </blockquote>
                ) : null}
                {m.hidden ? (
                  <p className="italic text-muted">
                    {m.hidden === "moderator" ? texts.hiddenByModerator : texts.hiddenBySender}
                  </p>
                ) : editing?.id === m.id ? (
                  <form
                    className="mt-1 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const body = editing.body.trim();
                      setEditing(null);
                      if (body) {
                        void call(`${base}/messages/${m.id}`, { method: "PATCH", body: { body } })
                          .then((updated) => merge([updated as ChatMessage]))
                          .catch(() => undefined);
                      }
                    }}
                  >
                    <input
                      className="flex-1 rounded-md border border-border px-2 py-1"
                      value={editing.body}
                      maxLength={4000}
                      onChange={(e) => setEditing({ id: m.id, body: e.target.value })}
                    />
                    <button type="submit" className={quietButtonClass}>
                      {texts.save}
                    </button>
                    <button
                      type="button"
                      className={quietButtonClass}
                      onClick={() => setEditing(null)}
                    >
                      {texts.cancel}
                    </button>
                  </form>
                ) : (
                  <p className="whitespace-pre-wrap break-words" data-testid="chat-body">
                    {m.body}
                  </p>
                )}
                {versions[m.id] ? (
                  <details open className="mt-1 text-xs text-muted">
                    <summary>{texts.versions}</summary>
                    <ul>
                      {versions[m.id]!.map((v) => (
                        <li key={v.writtenAt}>
                          <time dateTime={v.writtenAt}>{time(v.writtenAt)}</time>: {v.body}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {!m.hidden ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-sm">
                    {m.reactions.map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        aria-pressed={r.mine}
                        disabled={!props.canPost}
                        className="rounded-full border border-border px-2 aria-pressed:bg-accent-soft"
                        onClick={() =>
                          void call(`${base}/messages/${m.id}/reactions`, {
                            method: "POST",
                            body: { emoji: r.emoji, on: !r.mine },
                          }).then((u) => merge([u as ChatMessage]))
                        }
                      >
                        {r.emoji} {r.count}
                      </button>
                    ))}
                    {props.canPost ? (
                      <details className="relative">
                        <summary className="cursor-pointer list-none px-1 text-muted">＋</summary>
                        <div className="absolute z-10 flex items-center gap-1 rounded-md border border-border bg-bg p-1">
                          {REACTIONS.map((emoji) => (
                            <button key={emoji} type="button" onClick={() => react(m.id, emoji)}>
                              {emoji}
                            </button>
                          ))}
                          {/* Any other emoji: the same panel as the message field (P2.7b). */}
                          <EmojiPicker
                            texts={{ ...texts.emoji, open: texts.addReaction }}
                            locale={props.locale}
                            align="start"
                            trigger="…"
                            testId="reaction-more"
                            onPick={(emoji) => react(m.id, emoji)}
                          />
                        </div>
                      </details>
                    ) : null}
                    {props.canPost ? (
                      <button
                        type="button"
                        className={quietButtonClass}
                        onClick={() => setReplyTo(m)}
                      >
                        {texts.reply}
                      </button>
                    ) : null}
                    {!mine && m.kind === "text" && !m.hidden ? (
                      <button
                        type="button"
                        className={quietButtonClass}
                        onClick={() => setReporting(reporting === m.id ? null : m.id)}
                        data-testid="chat-report"
                      >
                        {texts.report}
                      </button>
                    ) : null}
                    {!mine && props.canModerate && m.kind === "text" && m.hidden !== "moderator" ? (
                      <button
                        type="button"
                        className={quietButtonClass}
                        onClick={() => {
                          if (!window.confirm(texts.moderateConfirm)) return;
                          void call(`${base}/messages/${m.id}/moderate`, {
                            method: "POST",
                            body: {},
                          }).then(() => refreshOne(m.id));
                        }}
                        data-testid="chat-moderate"
                      >
                        {texts.moderate}
                      </button>
                    ) : null}
                    {reporting === m.id ? (
                      <span className="flex w-full flex-wrap items-center gap-2 text-sm">
                        <label className="flex items-center gap-1">
                          <span className="sr-only">{texts.reportTitle}</span>
                          <select
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            className="rounded border border-border bg-bg px-1 py-0.5"
                            data-testid="chat-report-reason"
                          >
                            {Object.entries(texts.reportReasons).map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className={quietButtonClass}
                          onClick={() => void report(m.id)}
                          data-testid="chat-report-send"
                        >
                          {texts.reportSend}
                        </button>
                      </span>
                    ) : null}
                    {mine && props.canPost ? (
                      <>
                        <button
                          type="button"
                          className={quietButtonClass}
                          onClick={() => setEditing({ id: m.id, body: m.body })}
                        >
                          {texts.edit}
                        </button>
                        <button
                          type="button"
                          className={quietButtonClass}
                          onClick={() => {
                            if (!window.confirm(texts.deleteConfirm)) return;
                            void call(`${base}/messages/${m.id}`, { method: "DELETE" }).then(() =>
                              refreshOne(m.id),
                            );
                          }}
                        >
                          {texts.delete}
                        </button>
                        {readCount.get(m.id) ? (
                          <span className="ml-auto text-xs text-muted">
                            {fill(texts.readBy, { count: String(readCount.get(m.id)) })}
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
          {pending.map((p) => (
            <li
              key={p.id}
              className="max-w-[85%] self-end rounded-lg bg-accent-soft px-3 py-2 opacity-70"
              data-testid="chat-pending"
            >
              <p className="whitespace-pre-wrap break-words">{p.body}</p>
              <p className="text-xs text-muted">
                {p.state === "sending"
                  ? texts.sending
                  : p.state === "waiting"
                    ? texts.failed
                    : texts.refused}{" "}
                {p.state === "sending" ? null : (
                  <button
                    type="button"
                    className={quietButtonClass}
                    data-testid="chat-retry"
                    onClick={() => void deliver(p)}
                  >
                    {texts.retry}
                  </button>
                )}
              </p>
            </li>
          ))}
        </ol>
      </div>
      <p className="h-5 text-sm text-muted" aria-live="polite">
        {typingNames.length > 0 ? fill(texts.typing, { name: typingNames.join(", ") }) : ""}
      </p>
      {props.canPost ? (
        <form
          className="flex flex-col gap-1 bg-bg py-2"
          onSubmit={(e) => {
            e.preventDefault();
            const body = draft.trim();
            if (body) send(body);
          }}
        >
          {replyTo ? (
            <p className="text-sm text-muted">
              {fill(texts.replyingTo, { name: nameOf(replyTo.sender, replyTo.senderId) })}{" "}
              <button type="button" className={quietButtonClass} onClick={() => setReplyTo(null)}>
                {texts.cancel}
              </button>
            </p>
          ) : null}
          <div className="flex gap-2">
            <textarea
              ref={input}
              aria-label={texts.placeholder}
              placeholder={texts.placeholder}
              className="min-h-[2.5rem] flex-1 resize-y rounded-md border border-border px-3 py-2"
              maxLength={4000}
              rows={1}
              value={draft}
              data-testid="chat-input"
              onChange={(e) => {
                setDraft(e.target.value);
                if (socket.current?.readyState === WebSocket.OPEN) {
                  socket.current.send(JSON.stringify({ type: "typing", chatId }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const body = draft.trim();
                  if (body) send(body);
                }
              }}
            />
            <EmojiPicker texts={texts.emoji} locale={props.locale} onPick={insertEmoji} />
            <button type="submit" className={buttonClass} data-testid="chat-send">
              {texts.send}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
