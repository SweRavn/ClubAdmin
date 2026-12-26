// SPDX-License-Identifier: AGPL-3.0-only
// What a team may show today (P3.11): the registry's items that are built.
import { PUBLIC_GROUP_ITEMS, PUBLIC_ITEMS, type PublicGroupItem } from "@laganda/shared";

export const isAvailableGroupItem = (item: PublicGroupItem): boolean =>
  PUBLIC_ITEMS[item].available;
export const availableGroupItems = (): PublicGroupItem[] =>
  PUBLIC_GROUP_ITEMS.filter(isAvailableGroupItem);
