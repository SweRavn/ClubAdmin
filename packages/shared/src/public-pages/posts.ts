// SPDX-License-Identifier: AGPL-3.0-only
// Posts and pictures on the public pages (P3.11 part B, ADR 0077, decisions
// 8 to 18), as pure functions: whether a post is published or waits, whether
// a picture is shown or held back, and names and contact details in free text.

export const PUBLIC_POST_KINDS = ["match_report", "blog", "news"] as const;
export type PublicPostKind = (typeof PUBLIC_POST_KINDS)[number];
/** The registry item that shows a kind (PUBLIC_ITEMS). */
export const PUBLIC_POST_ITEMS = {
  match_report: "match_reports",
  blog: "blog",
  news: "news",
} as const satisfies Record<PublicPostKind, string>;

export const PUBLIC_POST_STATUSES = [
  "draft",
  "submitted",
  "waiting",
  "published",
  "returned",
  "withdrawn",
] as const;
export type PublicPostStatus = (typeof PUBLIC_POST_STATUSES)[number];

export const PUBLIC_POST_TITLE_MAX = 120;
export const PUBLIC_POST_BODY_MAX = 10_000;
export const PUBLIC_PICTURE_ALT_MAX = 250;
export const PUBLIC_POST_PICTURES_MAX = 10;
export const PUBLIC_POSTS_PER_DAY = 20;
export const PUBLIC_MASKS_MAX = 20;
/** Longest side in pixels of the images made of a post's picture. */
export const PUBLIC_POST_PICTURE_SIZES = [480, 960, 1600] as const;
/** Where an upload waits for the worker (deleted after processing, or by the bucket's rule). */
export const publicUploadKey = (pictureId: string): string => `public-uploads/${pictureId}`;

export const PUBLIC_WAITING_REASONS = [
  "needs_approval",
  "minor_author",
  "name_in_text",
  "match_not_over",
  "club_approves",
] as const;
export type PublicWaitingReason = (typeof PUBLIC_WAITING_REASONS)[number];

/** What whoever sent a post in may publish without anyone else. */
export type PublicSubmittedAs = "writer" | "group" | "club";

interface ApprovalFacts {
  submittedAs: PublicSubmittedAs;
  /** The author is below the adult age, or it is not known. */
  minorAuthor: boolean;
  clubApproves: boolean;
}

/** Decision 10: why somebody else must read it first, or null. */
export function approvalNeeded(
  facts: ApprovalFacts,
): "minor_author" | "club_approves" | "needs_approval" | null {
  if (facts.minorAuthor) return "minor_author";
  if (facts.submittedAs === "club") return null;
  if (facts.clubApproves) return "club_approves";
  return facts.submittedAs === "group" ? null : "needs_approval";
}

export interface PostFacts extends ApprovalFacts {
  /** An adult who may publish, and is not the author, has said yes to this text. */
  approved: boolean;
  /** A name typed by hand that may not be shown, or somebody's contact details. */
  nameInText: boolean;
  /** A children's match that is not over yet. */
  matchNotOver: boolean;
}

export type PostVerdict = { result: "publish" } | { result: "wait"; reason: PublicWaitingReason };

export function postVerdict(facts: PostFacts): PostVerdict {
  const reason =
    (facts.approved
      ? null
      : (approvalNeeded(facts) ?? (facts.nameInText ? "name_in_text" : null))) ??
    (facts.matchNotOver ? "match_not_over" : null);
  return reason ? { result: "wait", reason } : { result: "publish" };
}

// --- Pictures ------------------------------------------------------------------------

/** "Vem går att känna igen?" */
export const PUBLIC_RECOGNISABLE = ["nobody", "picked", "others"] as const;
export type PublicRecognisable = (typeof PUBLIC_RECOGNISABLE)[number];

export const PUBLIC_HELD_REASONS = [
  "not_ready",
  "protected",
  "consent_missing",
  "not_available_in_country",
  "others_recognisable",
  "needs_approval",
] as const;
export type PublicHeldReason = (typeof PUBLIC_HELD_REASONS)[number];

export interface PictureFacts {
  /** Checked, scanned and resized, its faces hidden. */
  ready: boolean;
  recognisable: PublicRecognisable;
  picked: readonly { protected: boolean; mayBeShown: boolean; child: boolean }[];
  /** The country's rule for pictures of children (country packs' childPictures). */
  childPictures: "standing_consent" | "unavailable";
  /** Somebody who may publish has looked at this picture. */
  reviewed: boolean;
  /** Its writer may not publish alone (approvalNeeded), or its alt text needs a look. */
  needsApproval: boolean;
}

export type PictureVerdict = { result: "show" } | { result: "hold"; reason: PublicHeldReason };

export function pictureVerdict(facts: PictureFacts): PictureVerdict {
  const hold = (reason: PublicHeldReason): PictureVerdict => ({ result: "hold", reason });
  if (!facts.ready) return hold("not_ready");
  if (facts.picked.some((p) => p.protected)) return hold("protected");
  if (
    facts.picked.some((p) => !p.mayBeShown) ||
    // Picked people who are gone (left, erased) are nobody's yes.
    (facts.recognisable === "picked" && facts.picked.length === 0)
  ) {
    return hold("consent_missing");
  }
  if (facts.childPictures === "unavailable" && facts.picked.some((p) => p.child)) {
    return hold("not_available_in_country");
  }
  if (!facts.reviewed) {
    if (facts.recognisable === "others") return hold("others_recognisable");
    if (facts.needsApproval) return hold("needs_approval");
  }
  return { result: "show" };
}

/** What anyone is told of a held picture: never whether somebody is protected or has not said yes. */
export const PUBLIC_HELD_SHOWN = [
  "not_ready",
  "cannot_be_shown",
  "not_available_in_country",
  "others_recognisable",
  "needs_approval",
] as const;
export type PublicHeldShown = (typeof PUBLIC_HELD_SHOWN)[number];
export const heldReasonShown = (reason: PublicHeldReason): PublicHeldShown =>
  reason === "protected" || reason === "consent_missing" ? "cannot_be_shown" : reason;

// --- Mentions --------------------------------------------------------------------------

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/** Somebody written about: `@{id}`; `@{}` is somebody taken away. */
export const mentionToken = (id: string): string => `@{${id}}`;

/** The people a text mentions, each once. */
export function mentionedIds(body: string): string[] {
  const ids = body.toLowerCase().matchAll(new RegExp(`@\\{(${UUID})\\}`, "g"));
  return [...new Set([...ids].map((m) => m[1]!))];
}

/** A name inside Markdown: without what would be read as markup. */
const plainName = (name: string) =>
  name
    .replace(/[*_[\]()<>#`{}\n]/g, " ")
    .replace(/ +/g, " ")
    .trim();

/**
 * The text with names in place of `@{0}`, `@{1}`, …; whoever has no name to
 * show is `someone` ("en spelare"), with a capital where a sentence begins.
 */
export function withNames(
  body: string,
  names: readonly (string | null)[],
  someone: string,
): string {
  return body.replace(/@\{([^{}\n]{0,40})\}/g, (_token, key: string, at: number) => {
    const name = /^\d+$/.test(key) ? names[Number(key)] : null;
    if (name) return plainName(name);
    const before = body.slice(0, at).trimEnd();
    return before === "" || /[.!?]$/.test(before) || /\n\s*$/.test(body.slice(0, at))
      ? someone.charAt(0).toUpperCase() + someone.slice(1)
      : someone;
  });
}

// --- Names and contact details typed by hand -----------------------------------------------

const CAPITALISED = /\p{Lu}[\p{L}\p{M}]*(?:[-’'][\p{L}\p{M}]+)*/gu;
const fold = (word: string) => word.toLocaleLowerCase("sv").normalize("NFC");
/** A word as it may be written of a name: also without a genitive s, and its parts. */
function forms(word: string): string[] {
  const whole = fold(word);
  const parts = whole.split(/[-’']/);
  return [whole, ...parts].flatMap((w) =>
    w.length > 2 && w.endsWith("s") ? [w, w.slice(0, -1)] : [w],
  );
}

/** Words that may be names, in lower case: what the check asks the database about. */
export function possibleNames(text: string): string[] {
  const words = new Set<string>();
  for (const [word] of text.matchAll(CAPITALISED)) for (const form of forms(word)) words.add(form);
  return [...words].filter((w) => w.length > 1).slice(0, 2_000);
}

export interface NamedPerson {
  personId: string;
  givenName: string;
  familyName: string;
  /** In the team the post is about: then one name is enough to tell who it is. */
  inTeam: boolean;
  /** Below the adult age, or not known. */
  child: boolean;
  /** May be named now (`name_publication`, complete, not protected). */
  mayBeShown: boolean;
}

const nameWords = (name: string) => name.split(/\s+/).filter(Boolean).map(fold);

/** The places in a text where one of the words stands with a capital letter. */
function places(text: string, words: ReadonlySet<string>) {
  return [...text.matchAll(CAPITALISED)].filter((m) => forms(m[0]).some((f) => words.has(f)));
}

/** Whether a person is named: with one name in their own team, with first and family name elsewhere. */
function isNamed(text: string, person: NamedPerson): { given: boolean; family: boolean } {
  const given = new Set(nameWords(person.givenName));
  const family = new Set(nameWords(person.familyName));
  const givenAt = places(text, given);
  const familyAt = places(text, family);
  if (person.inTeam) return { given: givenAt.length > 0, family: familyAt.length > 0 };
  // Next to each other: "Alva Berg", "Berg Alva".
  const both = givenAt.some((g) =>
    familyAt.some((f) => {
      const [first, second] = g.index < f.index ? [g, f] : [f, g];
      return second.index - (first.index + first[0].length) <= 2 && g.index !== f.index;
    }),
  );
  return { given: both, family: both };
}

export interface TypedNames {
  /** A name that may not stand there: somebody must look before it is published. */
  hold: boolean;
  /** The text, with a child's first name turned into a mention where that is certain. */
  body: string;
  /** Who was turned into a mention. */
  linked: string[];
}

/**
 * Looks for names typed by hand (decision 9). Held: anybody's name who may
 * not be shown, and always a child's family name. A child in the team who may
 * be shown becomes a mention, so that the name goes when the yes does; where
 * that is not certain (two with the name, or a title) it is held.
 */
export function typedNames(
  text: { body: string; others: readonly string[] },
  people: readonly NamedPerson[],
): TypedNames {
  // Mentions hold no names, and must not be read as words.
  let body = text.body;
  let hold = false;
  const linked: string[] = [];
  for (const person of people) {
    const inBody = isNamed(body, person);
    const inOthers = text.others.map((t) => isNamed(t, person));
    const given = inBody.given || inOthers.some((n) => n.given);
    const family = inBody.family || inOthers.some((n) => n.family);
    if (!given && !family) continue;
    if (!person.mayBeShown || (person.child && (family || inOthers.some((n) => n.given)))) {
      hold = true;
      continue;
    }
    if (!person.child || !person.inTeam) continue;
    const words = new Set(nameWords(person.givenName));
    const alone = people.every(
      (other) =>
        other === person ||
        !other.inTeam ||
        !nameWords(other.givenName).some((word) => words.has(word)),
    );
    if (!alone || words.size !== 1) {
      hold = true;
      continue;
    }
    const word = [...words][0]!;
    body = body.replace(CAPITALISED, (found) => {
      if (fold(found) === word) return mentionToken(person.personId);
      return fold(found) === `${word}s` ? `${mentionToken(person.personId)}s` : found;
    });
    linked.push(person.personId);
    // "Anna-Elsa" and the like stay as they were typed: somebody looks.
    if (isNamed(body, person).given) hold = true;
  }
  return { hold, body, linked };
}

const EMAIL = /[^\s@<>()[\]{},;:]+@[^\s@<>()[\]{},;:]+\.[\p{L}]{2,}/gu;
const PHONE = /(?:\+|\b0)[\d][\d\s()/-]{5,}\d/g;

/** A phone number as it is compared: its last eight digits. */
export const phoneKey = (phone: string): string => phone.replace(/\D/g, "").slice(-8);

/** Email addresses (lower case) and phone numbers (phoneKey) in a text. */
export function contactDetails(written: string): { emails: string[]; phones: string[] } {
  // The digits of a mention's ID are no phone number.
  const text = written.replace(new RegExp(`@\\{${UUID}\\}`, "gi"), "@{}");
  const emails = [...text.matchAll(EMAIL)].map((m) => m[0].toLowerCase().replace(/[.!?]+$/, ""));
  const phones = [...text.matchAll(PHONE)]
    .map((m) => m[0].replace(/\D/g, ""))
    .filter((digits) => digits.length >= 8 && digits.length <= 15)
    .map(phoneKey);
  return { emails: [...new Set(emails)], phones: [...new Set(phones)] };
}

// --- A children's match ------------------------------------------------------------------

/** Nothing is told of a children's match before it is over: its end, or two hours after its start. */
export function publishAfter(match: { startsAt: Date; endsAt: Date | null }): Date {
  const twoHours = new Date(match.startsAt.getTime() + 2 * 3_600_000);
  return match.endsAt && match.endsAt > match.startsAt ? match.endsAt : twoHours;
}
