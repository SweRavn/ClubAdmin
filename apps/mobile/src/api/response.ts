// SPDX-License-Identifier: AGPL-3.0-only
/** The body of a successful answer (the client throws for the others). */
export function data<T>(result: { data?: T }): T {
  if (result.data === undefined) throw new Error("empty response");
  return result.data;
}
