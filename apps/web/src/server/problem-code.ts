// SPDX-License-Identifier: AGPL-3.0-only
// The code a page shows for an API problem: what is missing (a second
// factor, a recent login), or the problem's detail code. Never its text.

export function problemCode(status: number, body: unknown): string {
  const problem = body as { detail?: unknown; type?: unknown } | null;
  const type = typeof problem?.type === "string" ? problem.type : "";
  if (status === 403 && type.endsWith("#mfa-required")) return "mfa_required";
  if (status === 403 && type.endsWith("#reauthentication-required")) {
    return "reauthentication_required";
  }
  const detail = problem?.detail;
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
}
