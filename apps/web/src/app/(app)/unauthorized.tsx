// SPDX-License-Identifier: AGPL-3.0-only
// Nothing here answers 401: who is not signed in is sent to the login
// page. Without this file Next.js sends its own page for it, with its
// styles, along with every page of ours (docs/performance.md).
export default function Unauthorized() {
  return null;
}
