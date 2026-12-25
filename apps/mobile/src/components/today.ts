// SPDX-License-Identifier: AGPL-3.0-only
// The phone's own day, for the date a form starts from.

/** Today in the phone's time zone, as YYYY-MM-DD. */
export function todayDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
