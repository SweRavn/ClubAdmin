// SPDX-License-Identifier: AGPL-3.0-only
// The server's time on a phone whose clock is wrong (P3.34, ADR 0035). Every
// answer of the API says what the time was; the difference, when it is more
// than the network's delay, corrects when attendance opens and the times of
// the marks. Known since this start of the app only: without a network the
// phone's own clock is all there is.

import { deviceClockOffset } from "@laganda/shared";

let offset: number | null = null;

/** An answer that took longer says nothing: the app may have slept meanwhile. */
const SLOW_MS = 5000;

/** The `Date` header of an answer from the API, and when it was asked for. */
export function noteServerTime(date: string | null, askedAt: number): void {
  const phoneNow = Date.now();
  if (phoneNow - askedAt > SLOW_MS || phoneNow < askedAt) return;
  const server = date === null ? Number.NaN : Date.parse(date);
  if (!Number.isNaN(server)) offset = deviceClockOffset(server, phoneNow, offset);
}

/** What to add to the phone's clock; 0 when it is right, or nothing is known. */
export const clockOffset = (): number => offset ?? 0;
export const serverNow = (): number => Date.now() + clockOffset();

/** A time by the phone's clock as the server's; never later than now (the clock was changed since). */
export function toServerTime(iso: string): string {
  const time = Math.min(Date.parse(iso), Date.now()) + clockOffset();
  return new Date(time).toISOString();
}

/** For tests. */
export function forgetServerTime(): void {
  offset = null;
}
