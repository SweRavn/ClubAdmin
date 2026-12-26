// SPDX-License-Identifier: AGPL-3.0-only
// Protection is a part of "Integritet och skydd" (/me/privacy): old links
// and bookmarks end up at its section.
import { redirect } from "next/navigation";

export default function ProtectionPage(): never {
  redirect("/me/privacy#protected-identity");
}
