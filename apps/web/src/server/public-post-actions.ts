// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of posts on the public pages (P3.11 part B, ADR 0077):
// writing and sending in, reading and approving, pictures' answers and
// hidden faces, reports, and "Här syns du". The API decides who may what.
import {
  isUuid,
  PUBLIC_MASKS_MAX,
  PUBLIC_POST_APPROVAL,
  PUBLIC_RECOGNISABLE,
  type PublicMask,
  PublicMaskSchema,
  type PublicRecognisable,
  z,
} from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { fromEditable, labelsOf } from "./post-mentions.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const isRecognisable = (value: string): value is PublicRecognisable =>
  (PUBLIC_RECOGNISABLE as readonly string[]).includes(value);
const postPage = (form: FormData, notice = "") =>
  `/public-posts/${text(form, "postId")}${notice ? `?${notice}=1` : ""}`;

const onPost = (
  form: FormData,
  path: string,
  method: ApiCall["method"],
  body?: unknown,
): ApiCall | null => {
  const postId = id(form, "postId");
  return postId ? { path: `/api/v1/public-posts/${postId}${path}`, method, body } : null;
};
const onPicture = (
  form: FormData,
  path: string,
  method: ApiCall["method"],
  body?: unknown,
): ApiCall | null => {
  const pictureId = id(form, "pictureId");
  return pictureId ? onPost(form, `/pictures/${pictureId}${path}`, method, body) : null;
};

const revisionOf = (value: string): number | undefined =>
  /^[1-9]\d{0,8}$/.test(value) ? Number(value) : undefined;
/** The pictures the page showed (components/seen-post.tsx): "<ID>:<revision>". */
const seenPictures = (form: FormData) =>
  form.getAll("seenPicture").flatMap((v) => {
    const [pictureId = "", value = ""] = typeof v === "string" ? v.split(":") : [];
    const revision = revisionOf(value);
    return isUuid(pictureId) && revision ? [{ id: pictureId, revision }] : [];
  });

const MasksSchema = z.array(PublicMaskSchema).max(PUBLIC_MASKS_MAX);
function masksOf(form: FormData, name: string): PublicMask[] | null {
  const value = text(form, name);
  if (!value) return [];
  try {
    const parsed = MasksSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The answers about a picture: who can be recognised, its description, and
 * the hidden faces, which are only ever added to. Also for an upload.
 */
export function pictureAnswers(form: FormData) {
  const recognisable = text(form, "recognisable");
  const [masks, newMasks] = [masksOf(form, "masks"), masksOf(form, "newMasks")];
  if (!masks || !newMasks) return null;
  const position = Number(text(form, "position") || "0");
  return {
    alt: text(form, "alt"),
    recognisable: isRecognisable(recognisable) ? recognisable : null,
    personIds:
      recognisable === "picked"
        ? form.getAll("personId").filter((v): v is string => typeof v === "string" && isUuid(v))
        : [],
    masks: [...masks, ...newMasks],
    position: Number.isInteger(position) && position >= 0 ? position : 0,
  };
}

export const PUBLIC_POST_ACTIONS: Record<string, FormAction> = {
  "public-post-save": {
    call: (form) => {
      const postId = id(form, "postId");
      const groupId = id(form, "groupId");
      const clubId = id(form, "clubId");
      const kind = text(form, "kind");
      if (!postId || (!groupId && !clubId)) return null;
      const activityId = id(form, "activityId");
      if (kind === "match_report" && !activityId) {
        return { invalid: "match_report_match", fields: { activityId: "required" } };
      }
      const body = {
        title: text(form, "title"),
        body: fromEditable(text(form, "body"), labelsOf(form)),
        announcementId: id(form, "announcementId"),
      };
      const save: ApiCall = groupId
        ? {
            path: `/api/v1/groups/${groupId}/public-posts/${postId}`,
            method: "PUT",
            body: { ...body, kind, activityId },
          }
        : { path: `/api/v1/clubs/${clubId}/public-posts/${postId}`, method: "PUT", body };
      // "Publicera" saves what stands in the fields first.
      return text(form, "send")
        ? [
            save,
            {
              path: `/api/v1/public-posts/${postId}/submit`,
              method: "POST",
              // The text is the one just saved; the pictures are those of the page.
              bodyFrom: (saved) => ({
                revision: (saved as { revision?: number } | null)?.revision,
                pictures: seenPictures(form),
              }),
            },
          ]
        : save;
    },
    done: (form) => postPage(form, text(form, "send") ? "" : "saved"),
  },
  "public-post-approve": {
    call: (form) =>
      onPost(form, "/approve", "POST", {
        revision: revisionOf(text(form, "revision")),
        pictures: seenPictures(form),
        confirmedPictureIds: form
          .getAll("confirmed")
          .filter((v): v is string => typeof v === "string" && isUuid(v)),
      }),
    done: (form) => postPage(form),
  },
  "public-post-return": {
    call: (form) => {
      const message = text(form, "message");
      return message
        ? onPost(form, "/return", "POST", { message })
        : { invalid: "invalid_input", fields: { message: "required" } };
    },
    done: (form) => postPage(form),
  },
  "public-post-withdraw": {
    call: (form) => onPost(form, "/withdraw", "POST"),
    done: (form) => postPage(form),
  },
  "public-post-reports-handled": {
    call: (form) => onPost(form, "/reports/handle", "POST"),
    done: (form) => postPage(form),
  },
  "public-picture-answers": {
    call: (form) => {
      const answers = pictureAnswers(form);
      return answers && onPicture(form, "", "PUT", answers);
    },
    done: (form) => postPage(form, "saved"),
  },
  "public-picture-remove": {
    call: (form) => onPicture(form, "", "DELETE"),
    done: (form) => postPage(form),
  },
  "public-picture-review": {
    call: (form) =>
      onPicture(form, "/review", "POST", {
        show: text(form, "show") === "true",
        revision: revisionOf(text(form, "revision")),
      }),
    done: (form) => postPage(form),
  },
  "public-site-approval": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const postApproval = text(form, "postApproval");
      return clubId && (PUBLIC_POST_APPROVAL as readonly string[]).includes(postApproval)
        ? { path: `/api/v1/clubs/${clubId}/public-site`, method: "PATCH", body: { postApproval } }
        : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/public-site`,
  },
  "group-member-posts": {
    call: (form) => {
      const groupId = id(form, "groupId");
      return groupId
        ? {
            path: `/api/v1/groups/${groupId}/public-page`,
            method: "PATCH",
            body: { memberPosts: text(form, "on") === "true" },
          }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/public-page`,
  },
  "public-appearance-remove": {
    call: (form) => {
      const appearanceId = id(form, "appearanceId");
      return appearanceId
        ? { path: `/api/v1/me/public-appearances/${appearanceId}`, method: "DELETE" }
        : null;
    },
    done: () => "/me/privacy?appearance=removed#appearances",
  },
};
