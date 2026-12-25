// SPDX-License-Identifier: AGPL-3.0-only
// Which text and pictures the page shows (P3.11 part B, ADR 0077): sent with
// "Publicera", so that nobody approves what they have not had in front of
// them. Plain hidden fields: it works without JavaScript.
import type { Post, PostPicture } from "@laganda/shared";

export function SeenPictures({ pictures }: { pictures: readonly PostPicture[] }) {
  return pictures.map((p) =>
    p.revision === null ? null : (
      <input key={p.id} type="hidden" name="seenPicture" value={`${p.id}:${p.revision}`} />
    ),
  );
}

export function SeenPost({ post }: { post: Pick<Post, "revision" | "pictures"> }) {
  return (
    <>
      <input type="hidden" name="revision" value={post.revision} />
      <SeenPictures pictures={post.pictures} />
    </>
  );
}
