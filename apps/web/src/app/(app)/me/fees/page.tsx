// SPDX-License-Identifier: AGPL-3.0-only
// "Mina avgifter" is part of "Avgifter och betalningar" (P3.7, decision 6):
// one page for everything a member pays.
import { redirect } from "next/navigation";

export default function MyFeesPage(): never {
  redirect("/me/payments");
}
