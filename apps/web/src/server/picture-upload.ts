// SPDX-License-Identifier: AGPL-3.0-only
// A picture on its way to the storage (ADR 0061): the browser posts it here,
// and the server starts the upload in the API, puts the image to the
// pre-signed link and tells the API that it is there. The browser never talks
// to the storage. The API's pictures all work the same way, so the forms and
// the text editor (ADR 0088) share this.

import {
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  type PictureContentType,
  PictureUploadStartedSchema,
} from "@laganda/shared";
import type { NextRequest } from "next/server";

import { apiFetch } from "./api.ts";
import type { SessionRecord } from "./session-store.ts";

const isPictureType = (type: string): type is PictureContentType =>
  (PICTURE_CONTENT_TYPES as readonly string[]).includes(type);

export type ApiCall = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ ok: boolean; json: unknown; code: string }>;

/** Calls the API as this person; `code` is the API's, or "failed". */
export const apiCaller =
  (request: NextRequest, record: SessionRecord, base: string): ApiCall =>
  async (method, path, body) => {
    const res = await apiFetch(`${base}${path}`, record, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      forwardedFor: request.headers.get("x-forwarded-for"),
    });
    const json: unknown = await res.json().catch(() => null);
    const detail = (json as { detail?: unknown } | null)?.detail;
    const code = typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
    return { ok: res.ok, json, code };
  };

/** What is wrong with the file, before anything is started. */
export function pictureProblem(file: FormDataEntryValue | null): string | null {
  if (!(file instanceof File) || file.size === 0) return "invalid_input";
  if (file.size > PICTURE_MAX_BYTES) return "picture_too_large";
  return isPictureType(file.type) ? null : "picture_type_not_allowed";
}

/** `path` starts an upload; `path/<id>/uploaded` ends it. */
export async function storePicture(
  call: ApiCall,
  path: string,
  file: FormDataEntryValue | null,
): Promise<{ id: string } | { error: string }> {
  const wrong = pictureProblem(file);
  if (wrong || !(file instanceof File)) return { error: wrong ?? "invalid_input" };
  const start = await call("POST", path, { contentType: file.type, size: file.size });
  if (!start.ok) return { error: start.code };
  const { pictureId, uploadUrl } = PictureUploadStartedSchema.parse(start.json);
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    // fetch sends the buffer's length as content-length (signed in the link).
    headers: { "content-type": file.type },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return { error: "picture_upload_failed" };
  const uploaded = await call("POST", `${path}/${pictureId}/uploaded`);
  return uploaded.ok ? { id: pictureId } : { error: uploaded.code };
}
