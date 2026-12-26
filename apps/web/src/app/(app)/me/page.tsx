// SPDX-License-Identifier: AGPL-3.0-only
// "Mitt konto" is a part of "Min profil" (/me/profile): old links, bookmarks
// and notices end up there, with what their address said (the browser keeps
// a #place by itself).
import { redirect } from "next/navigation";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AccountPage({ searchParams }: Props): Promise<never> {
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) =>
      [value ?? []].flat().map((v) => [key, v]),
    ),
  );
  redirect(query.size > 0 ? `/me/profile?${query.toString()}` : "/me/profile");
}
