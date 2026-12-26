// SPDX-License-Identifier: AGPL-3.0-only
// Which invitation a page's address is about, and the language a link to the
// login carries: someone who is not logged in gets the invitation's pages in
// the club's language (its text also in English, `InClubLanguage`), not in
// whatever their browser asks for.
import { type Locale, localeOf } from "@laganda/i18n";

export type InvitationSecret =
  | { kind: "token" | "code"; secret: string; proof: string | undefined }
  | { kind: "guardian"; secret: string };

/** Codes as people type them: upper case, without spaces and dashes. */
export const normalizedCode = (code: string) =>
  code.toUpperCase().replace(/[\s-]/g, "").slice(0, 32);

const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export function invitationInPath(path: string): InvitationSecret | null {
  const url = new URL(path, "https://internal.invalid");
  const proof = url.searchParams.get("proof") ?? undefined;
  const code = url.pathname === "/join" ? normalizedCode(url.searchParams.get("code") ?? "") : "";
  if (code) return { kind: "code", secret: code, proof };
  const token = decoded(/^\/join\/([^/]+)$/.exec(url.pathname)?.[1] ?? "");
  if (token && token.length <= 100) return { kind: "token", secret: token, proof };
  const guardian = decoded(/^\/guardian-invitations\/([^/]+)$/.exec(url.pathname)?.[1] ?? "");
  return guardian.length >= 20 && guardian.length <= 200
    ? { kind: "guardian", secret: guardian }
    : null;
}

/** Pages that an invitation leads to and that take its language (`lang`) with them. */
const WITH_LANG = new Set(["/login", "/me/profile"]);

/** `&lang=sv` for a link from an invitation to one of them. */
export const langParam = (clubLocale: string | null | undefined): string => {
  const locale = localeOf(clubLocale);
  return locale ? `&lang=${locale}` : "";
};

export function langInPath(path: string): Locale | null {
  const url = new URL(path, "https://internal.invalid");
  return WITH_LANG.has(url.pathname) ? localeOf(url.searchParams.get("lang")) : null;
}
