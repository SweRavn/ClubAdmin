// SPDX-License-Identifier: AGPL-3.0-only
// The calendar of a bookable place (P3.15), as rows of half hours with a
// column per space. A space is taken when a booking has one of its units, so
// the whole hall is taken while one court is. Pure, for the page and tests.
import { localDate, localTime, spacesCollide } from "@laganda/shared";

export const ROW_MINUTES = 30;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const clockOf = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export interface GridItem {
  startsAt: string;
  endsAt: string;
  space: { units: readonly number[] };
}

/** A booking's part of a local day in minutes after midnight, or null outside it. */
export function minutesOnDay(
  item: { startsAt: string; endsAt: string },
  date: string,
  timeZone: string,
): { from: number; to: number } | null {
  const start = new Date(item.startsAt);
  const end = new Date(item.endsAt);
  const [first, last] = [localDate(start, timeZone), localDate(end, timeZone)];
  if (first > date || last < date) return null;
  const from = first < date ? 0 : minutesOf(localTime(start, timeZone));
  const to = last > date ? 1440 : minutesOf(localTime(end, timeZone));
  return to > from ? { from, to } : null;
}

export type GridCell<T> =
  | { kind: "taken"; rows: number; items: T[] }
  | { kind: "free" }
  | { kind: "closed" }
  /** Covered by the cell above. */
  | { kind: "covered" };

export interface DayGrid<T> {
  rows: { minutes: number; time: string }[];
  /** Per space, a cell per row. */
  columns: GridCell<T>[][];
}

/** The day from opening to closing, longer where something is booked outside. */
export function dayGrid<T extends GridItem>(input: {
  date: string;
  timeZone: string;
  opens: string | null;
  closes: string | null;
  spaces: readonly { units: readonly number[] }[];
  items: readonly T[];
}): DayGrid<T> {
  const { date, timeZone, spaces } = input;
  const opens = input.opens === null ? null : minutesOf(input.opens);
  const closes = input.closes === null ? null : minutesOf(input.closes);
  const placed = input.items.flatMap((item) => {
    const at = minutesOnDay(item, date, timeZone);
    return at ? [{ item, ...at }] : [];
  });
  const starts = [...placed.map((p) => p.from), ...(opens === null ? [] : [opens])];
  const ends = [...placed.map((p) => p.to), ...(closes === null ? [] : [closes])];
  if (starts.length === 0) return { rows: [], columns: spaces.map(() => []) };
  const first = Math.floor(Math.min(...starts) / ROW_MINUTES);
  const last = Math.ceil(Math.max(...ends) / ROW_MINUTES);
  const rows = Array.from({ length: last - first }, (_, i) => {
    const minutes = (first + i) * ROW_MINUTES;
    return { minutes, time: clockOf(minutes) };
  });
  const columns = spaces.map((space) => {
    const cells: GridCell<T>[] = rows.map(({ minutes }) =>
      opens !== null && closes !== null && minutes >= opens && minutes + ROW_MINUTES <= closes
        ? { kind: "free" }
        : { kind: "closed" },
    );
    // Bookings that touch the same rows (two courts, seen from the whole
    // hall) share a cell.
    const blocks: { from: number; to: number; items: T[] }[] = [];
    for (const p of placed
      .filter((x) => spacesCollide(x.item.space.units, space.units))
      .sort((a, b) => a.from - b.from || a.to - b.to)) {
      const from = Math.floor(p.from / ROW_MINUTES) - first;
      const to = Math.ceil(p.to / ROW_MINUTES) - first;
      const block = blocks.at(-1);
      if (block && from < block.to) {
        block.to = Math.max(block.to, to);
        block.items.push(p.item);
      } else blocks.push({ from, to, items: [p.item] });
    }
    for (const block of blocks) {
      cells[block.from] = { kind: "taken", rows: block.to - block.from, items: block.items };
      for (let i = block.from + 1; i < block.to; i++) cells[i] = { kind: "covered" };
    }
    return cells;
  });
  return { rows, columns };
}

/** Which other spaces are taken when each is booked. */
export const collisionsOf = <T extends { units: readonly number[] }>(
  spaces: readonly T[],
): { space: T; others: T[] }[] =>
  spaces.map((space) => ({
    space,
    others: spaces.filter((o) => o !== space && spacesCollide(o.units, space.units)),
  }));
