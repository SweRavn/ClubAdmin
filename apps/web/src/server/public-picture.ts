// SPDX-License-Identifier: AGPL-3.0-only
// A picture of a public page (P3.11, ADR 0077; P3.13): the API says at every
// request whether it is still shown; the bytes come from this address, so
// the visitor's browser talks to nobody else.
import { apiFetch } from "./api.ts";

const HEADERS = ["content-type", "etag", "cache-control", "x-robots-tag", "retry-after"];

export async function publicPicture(request: Request, path: string): Promise<Response> {
  const known = request.headers.get("if-none-match");
  const res = await apiFetch(`/api/v1/public/${path}`, null, {
    headers: { accept: "image/webp", ...(known ? { "if-none-match": known } : {}) },
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const shown = res.ok || res.status === 304;
  // Read, not cancelled: Next.js keeps a second branch of the body, and the
  // promise of a cancelled branch waits for it, so the visitor would too.
  if (!shown) await res.arrayBuffer();
  const headers = new Headers();
  for (const name of HEADERS) {
    const value = res.headers.get(name);
    if (value && (shown || name === "retry-after")) headers.set(name, value);
  }
  return new Response(res.ok ? res.body : null, {
    status: shown || res.status === 429 ? res.status : 404,
    headers,
  });
}
