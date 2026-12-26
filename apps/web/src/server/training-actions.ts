// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the training library (P3.13, ADR 0078): an exercise or a
// session as typed, whole: the API saves it as a new version. The API checks
// the values.

import {
  type CopySharedTrainingItemInput,
  type CreateTrainingItemInput,
  type DecideSharedContentReportInput,
  isUuid,
  type PutActivityTrainingPlansInput,
  type PutSeriesTrainingPlansInput,
  type PutTrainingItemInput,
  SHARED_CONTENT_DECISIONS,
  SHARED_CONTENT_REASONS,
  type ShareTrainingItemInput,
  TRAINING_ITEM_KINDS,
  TRAINING_LANGUAGES,
  TRAINING_LICENCES,
  TRAINING_MINUTES_MAX,
  TRAINING_PICTURES_MAX,
  TRAINING_REACHES,
  TRAINING_TAGS,
  TRAINING_TEXTS,
  TRAINING_VIDEOS_MAX,
  type TrainingItem,
  trainingTextPictures,
  UI_LOCALES,
} from "@laganda/shared";

import { contentReportOf } from "./content-report.ts";
import type { FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.replaceAll("\r\n", "\n").trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const oneOf = <T extends string>(values: readonly T[], value: string): T | undefined =>
  values.find((v) => v === value);
const saved = (form: FormData, fallback: string) => {
  const back = safeReturnTo(text(form, "back"), fallback);
  return `${back}${back.includes("?") ? "&" : "?"}saved=1`;
};
const library = (form: FormData) => `/clubs/${text(form, "clubId")}/training`;
const api = (clubId: string) => `/api/v1/clubs/${clubId}/training-items`;

/** A free block, or an exercise without minutes of its own, is this long at first. */
export const NEW_BLOCK_MINUTES = 10;

type Body = Omit<PutTrainingItemInput, "ifVersion">;
interface Row {
  exerciseVersionId: string | null;
  minutes: number;
  text: string | null;
}

/** The item with nothing changed: what a save that adds one thing starts from. */
export function trainingBody(item: TrainingItem): Body {
  return {
    ...item.version.content,
    pictures: item.version.pictures.map(({ id, alt }) => ({ id, alt })),
    blocks: item.version.blocks.map((b) => ({
      minutes: b.minutes,
      text: b.text,
      exerciseVersionId: b.exercise?.versionId ?? b.goneVersionId ?? null,
    })),
  };
}

/** The item as typed, or what is wrong per field. */
export function trainingItemOf(
  form: FormData,
): { body: Body } | { fields: Record<string, string> } {
  const wrong: Record<string, string> = {};
  const number = (name: string, min: number, max: number): number | null => {
    const typed = text(form, name);
    if (!typed) return null;
    const value = Number(typed);
    if (/^\d{1,3}$/.test(typed) && value >= min && value <= max) return value;
    wrong[name] = "invalid";
    return null;
  };
  const session = text(form, "kind") === "session";
  const title = text(form, "title");
  if (!title) wrong.title = "required";
  const content = {
    title,
    language: oneOf(TRAINING_LANGUAGES, text(form, "language")) ?? "sv",
    profileKey: text(form, "profileKey") || null,
    purpose: text(form, "purpose") || null,
    ageFrom: number("ageFrom", 0, 120),
    ageTo: number("ageTo", 0, 120),
    playersFrom: number("playersFrom", 1, 200),
    playersTo: number("playersTo", 1, 200),
    minutes: number("minutes", 1, TRAINING_MINUTES_MAX),
    equipment: text(form, "equipment") || null,
    area: text(form, "area") || null,
    tags: TRAINING_TAGS.filter((tag) => form.getAll("tag").includes(tag)),
  };
  for (const [from, to] of [
    ["ageFrom", "ageTo"],
    ["playersFrom", "playersTo"],
  ] as const) {
    const [low, high] = [content[from], content[to]];
    if (low !== null && high !== null && low > high) wrong[to] = "too_small";
  }
  const parts = session
    ? { blocks: blocksOf(form, wrong) }
    : {
        instructions: text(form, "instructions") || null,
        variations: text(form, "variations") || null,
        coachingPoints: text(form, "coachingPoints") || null,
        videos: videosOf(form, wrong),
        pictures: picturesOf(form, wrong),
      };
  return Object.keys(wrong).length > 0 ? { fields: wrong } : { body: { ...content, ...parts } };
}

/** Rows `video.<n>.url` and `.caption`; an emptied address takes the film away. */
function videosOf(form: FormData, wrong: Record<string, string>) {
  const videos: { url: string; caption: string | null }[] = [];
  for (let i = 0; i < TRAINING_VIDEOS_MAX; i++) {
    const url = text(form, `video.${i}.url`);
    if (!url) continue;
    if (!URL.canParse(url) || new URL(url).protocol !== "https:")
      wrong[`video.${i}.url`] = "invalid_format";
    videos.push({ url, caption: text(form, `video.${i}.caption`) || null });
  }
  return videos;
}

/**
 * The pictures of the list, and then those in the texts (ADR 0088), which the
 * list does not have: a picture taken out of the texts is gone, and one taken
 * out of the list stays if a text has it.
 */
function picturesOf(form: FormData, wrong: Record<string, string>) {
  const removed = id(form, "removePicture");
  const listed = form
    .getAll("picture")
    .filter((v): v is string => typeof v === "string" && isUuid(v) && v !== removed)
    .map((picture) => ({ id: picture, alt: text(form, `alt.${picture}`) || null }));
  const texts = Object.fromEntries(TRAINING_TEXTS.map((name) => [name, text(form, name)]));
  const inTexts = trainingTextPictures(texts)
    .filter((p) => !listed.some((l) => l.id === p.id))
    .map((p) => ({ id: p.id, alt: p.alt.slice(0, 300) || null }));
  const all = [...listed, ...inTexts];
  const last = TRAINING_TEXTS.findLast(
    (name) => trainingTextPictures({ [name]: texts[name] }).length > 0,
  );
  if (all.length > TRAINING_PICTURES_MAX && last) wrong[last] = "pictures_full";
  return all;
}

/** One row moved or taken out, by the button that was used or a drop. */
function moveRow(form: FormData, rows: unknown[]): void {
  const place = (name: string): number | null => {
    const value = text(form, name);
    return /^\d{1,2}$/.test(value) && Number(value) < rows.length ? Number(value) : null;
  };
  const move = (from: number, to: number) => {
    const [row] = rows.splice(from, 1);
    if (row) rows.splice(to, 0, row);
  };
  const [up, down, remove, dragged, dropped] = [
    place("up"),
    place("down"),
    place("remove"),
    place("dragged"),
    place("dropped"),
  ];
  if (up) move(up, up - 1);
  else if (down !== null) move(down, down + 1);
  else if (remove !== null) rows.splice(remove, 1);
  else if (dragged !== null && dropped !== null) move(dragged, dropped);
}

/**
 * Rows `minutes.<n>`, `text.<n>` and `exercise.<n>` as they stand, with one
 * moved, taken out, renewed or added by the button that was used.
 */
function blocksOf(form: FormData, wrong: Record<string, string>): Row[] {
  const minutesOf = (name: string): number => {
    const typed = text(form, name);
    if (/^\d{1,3}$/.test(typed) && Number(typed) >= 1 && Number(typed) <= TRAINING_MINUTES_MAX)
      return Number(typed);
    wrong[name] = typed ? "invalid" : "required";
    return 1;
  };
  const rows: Row[] = [];
  const removed = text(form, "remove");
  for (let i = 0; form.has(`minutes.${i}`); i++) {
    const exerciseVersionId =
      (text(form, "useNewer") === String(i) ? id(form, `newer.${i}`) : null) ??
      id(form, `exercise.${i}`);
    const row = {
      exerciseVersionId,
      // What is taken out may be wrong.
      minutes: removed === String(i) ? 1 : minutesOf(`minutes.${i}`),
      text: text(form, `text.${i}`) || null,
    };
    if (!row.text && !exerciseVersionId && removed !== String(i)) wrong[`text.${i}`] = "required";
    rows.push(row);
  }
  moveRow(form, rows);
  // "<version>:<minutes>" from an exercise's button.
  const [added = "", minutes = ""] = text(form, "add").split(":");
  if (isUuid(added)) {
    rows.push({
      exerciseVersionId: added,
      minutes: /^\d{1,3}$/.test(minutes) ? Number(minutes) : NEW_BLOCK_MINUTES,
      text: null,
    });
  }
  const typed = text(form, "newText");
  if (typed) rows.push({ exerciseVersionId: null, minutes: minutesOf("newMinutes"), text: typed });
  return rows;
}

/** A plan's rows `version.<n>` and `note.<n>`, with what the button did. */
function planItemsOf(form: FormData): { versionId: string; note: string | null }[] {
  const rows: { versionId: string; note: string | null }[] = [];
  for (let i = 0; form.has(`version.${i}`); i++) {
    const versionId =
      (text(form, "useNewer") === String(i) ? id(form, `newer.${i}`) : null) ??
      id(form, `version.${i}`);
    if (versionId) rows.push({ versionId, note: text(form, `note.${i}`) || null });
  }
  moveRow(form, rows);
  const added = id(form, "add");
  if (added) rows.push({ versionId: added, note: null });
  return rows;
}
/** The page of a plan, of an activity or of a series from a date. */
const planPage = (form: FormData): string => {
  const activityId = id(form, "activityId");
  if (activityId) return `/activities/${activityId}/training-plan`;
  const page = `/activity-series/${text(form, "seriesId")}/training-plan`;
  return text(form, "drop") ? page : `${page}?from=${text(form, "fromDate")}`;
};

const itemCall = (
  method: "PATCH" | "DELETE" | "POST",
  suffix: string,
  body?: unknown,
): FormAction["call"] => {
  return (form) => {
    const [clubId, itemId] = [id(form, "clubId"), id(form, "itemId")];
    if (!clubId || !itemId) return null;
    return {
      path: `${api(clubId)}/${itemId}${suffix}`,
      method,
      ...(body === undefined ? {} : { body }),
    };
  };
};
/** What was made opens in the editor. */
const openNew = (form: FormData, result: unknown) => {
  const made = (result as { id?: unknown } | null)?.id;
  return typeof made === "string" ? `${library(form)}/${made}/edit?saved=1` : library(form);
};

export const TRAINING_ACTIONS: Record<string, FormAction> = {
  "training-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = oneOf(TRAINING_ITEM_KINDS, text(form, "kind"));
      if (!clubId || !kind) return null;
      const typed = trainingItemOf(form);
      if ("fields" in typed) return { invalid: "invalid_input", fields: typed.fields };
      return {
        path: api(clubId),
        method: "POST",
        body: { kind, ...typed.body } satisfies CreateTrainingItemInput,
      };
    },
    done: openNew,
  },
  "training-save": {
    call: (form) => {
      const [clubId, itemId] = [id(form, "clubId"), id(form, "itemId")];
      if (!clubId || !itemId) return null;
      // Left out after a refused save: what the other person wrote is read first.
      const ifVersion = id(form, "ifVersion");
      if (!ifVersion) return { invalid: "item_changed" };
      const typed = trainingItemOf(form);
      if ("fields" in typed) return { invalid: "invalid_input", fields: typed.fields };
      return {
        path: `${api(clubId)}/${itemId}`,
        method: "PUT",
        body: { ifVersion, ...typed.body } satisfies PutTrainingItemInput,
      };
    },
    done: (form) => saved(form, `${library(form)}/${text(form, "itemId")}/edit`),
  },
  // Plans on activities and series (part B): the whole list, saved by every
  // button. `drop`: no own plan, or no change at the date.
  "training-plan-save": {
    call: (form) => {
      const items = text(form, "drop") ? null : planItemsOf(form);
      const activityId = id(form, "activityId");
      if (activityId) {
        return {
          path: `/api/v1/activities/${activityId}/training-plans`,
          method: "PUT",
          body: { items } satisfies PutActivityTrainingPlansInput,
        };
      }
      const seriesId = id(form, "seriesId");
      if (!seriesId) return null;
      return {
        path: `/api/v1/activity-series/${seriesId}/training-plans`,
        method: "PUT",
        body: { fromDate: text(form, "fromDate"), items } satisfies PutSeriesTrainingPlansInput,
      };
    },
    done: (form) => saved(form, planPage(form)),
  },
  // Shows a draft to the club's leaders, and takes an archived item back.
  "training-show": {
    call: itemCall("PATCH", "", { status: "club" }),
    done: (form) => saved(form, `${library(form)}/${text(form, "itemId")}`),
  },
  // A deleted draft has no page to come back to.
  "training-remove": {
    call: itemCall("DELETE", ""),
    done: (form) => `${library(form)}?removed=1`,
  },
  "training-copy": { call: itemCall("POST", "/copies", {}), done: openNew },
  // Between clubs (part C).
  "training-copy-shared": {
    call: (form) => {
      const [clubId, sharedVersionId] = [id(form, "clubId"), id(form, "sharedVersionId")];
      if (!clubId || !sharedVersionId) return null;
      return {
        path: `${api(clubId)}/from-shared`,
        method: "POST",
        body: { sharedVersionId } satisfies CopySharedTrainingItemInput,
      };
    },
    done: openNew,
  },
  "training-share": {
    call: (form) => {
      const [clubId, itemId] = [id(form, "clubId"), id(form, "itemId")];
      const ifVersion = id(form, "ifVersion");
      if (!clubId || !itemId || !ifVersion) return null;
      const licence = oneOf(TRAINING_LICENCES, text(form, "licence"));
      const reach = oneOf(TRAINING_REACHES, text(form, "reach"));
      const fields: Record<string, string> = {};
      if (!licence) fields.licence = "required";
      if (!reach) fields.reach = "required";
      for (const name of ["confirmRights", "confirmNoNames"])
        if (!form.has(name)) fields[name] = "required";
      if (!licence || !reach || Object.keys(fields).length > 0)
        return { invalid: "invalid_input", fields };
      return {
        path: `${api(clubId)}/${itemId}/publication`,
        method: "POST",
        body: {
          ifVersion,
          reach,
          licence,
          confirmRights: true,
          confirmNoNames: true,
          // Only asked when there are pictures; the API knows whether it was needed.
          ...(form.has("confirmPicturesShowNobody") ? { confirmPicturesShowNobody: true } : {}),
        } satisfies ShareTrainingItemInput,
      };
    },
    done: (form) => `${library(form)}/${text(form, "itemId")}?shared=1`,
  },
  // Reports of what clubs share, and the operators' decisions (part D).
  "training-report": {
    call: (form) => {
      const sharedItemId = id(form, "sharedItemId");
      if (!sharedItemId) return null;
      const report = contentReportOf(form, oneOf(UI_LOCALES, text(form, "locale")) ?? "sv");
      return "invalid" in report
        ? report
        : {
            path: `/api/v1/shared-training-items/${sharedItemId}/reports`,
            method: "POST",
            body: report.body,
          };
    },
    done: (form) => `/shared-training/${text(form, "sharedItemId")}?reported=1`,
  },
  "decide-content-report": {
    call: (form) => {
      const reportId = id(form, "reportId");
      const decision = oneOf(SHARED_CONTENT_DECISIONS, text(form, "decision"));
      const ground = oneOf(SHARED_CONTENT_REASONS, text(form, "ground"));
      const reason = text(form, "reason");
      const itemIds = form.getAll("itemId").filter((v) => typeof v === "string" && isUuid(v));
      const fields: Record<string, string> = {};
      if (!decision) fields.decision = "required";
      if (decision === "hide" && !ground) fields.ground = "required";
      if (!reason) fields.reason = "required";
      // A session's exercises are chosen one by one: something must be.
      if (form.has("parts") && decision !== "keep" && itemIds.length === 0)
        fields.itemId = "required";
      if (!reportId || !decision || Object.keys(fields).length > 0)
        return { invalid: "invalid_input", fields };
      return {
        path: `/api/v1/ops/shared-content-reports/${reportId}/decision`,
        method: "POST",
        body: {
          decision,
          reason,
          ...(decision === "hide" && ground ? { ground } : {}),
          ...(decision !== "keep" && itemIds.length > 0 ? { itemIds: itemIds as string[] } : {}),
        } satisfies DecideSharedContentReportInput,
      };
    },
    done: () => "/ops/shared-content-reports?saved=1",
  },
  "training-withdraw": {
    call: itemCall("DELETE", "/publication"),
    done: (form) => saved(form, `${library(form)}/${text(form, "itemId")}`),
  },
};
