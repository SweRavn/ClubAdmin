// SPDX-License-Identifier: AGPL-3.0-only
// What a team may show today (P3.11): match reports and the blog come with
// part B, and have no words here before that.
import { PUBLIC_GROUP_ITEMS, PUBLIC_ITEMS, type PublicGroupItem } from "@laganda/shared";

export type AvailableGroupItem = Exclude<PublicGroupItem, "match_reports" | "blog">;

export const isAvailableGroupItem = (item: PublicGroupItem): item is AvailableGroupItem =>
  PUBLIC_ITEMS[item].available;
export const availableGroupItems = (): AvailableGroupItem[] =>
  PUBLIC_GROUP_ITEMS.filter(isAvailableGroupItem);
