// SPDX-License-Identifier: AGPL-3.0-only
// Every address that is no page. Its 404 has the app's frame, so someone
// logged in keeps the menu; the 404 of src/app/not-found.tsx has none, since
// Next.js sends that one along with every page of the app.

import { notFound } from "next/navigation";

export default function UnknownAddress(): never {
  notFound();
}
