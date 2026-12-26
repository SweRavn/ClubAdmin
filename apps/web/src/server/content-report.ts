// SPDX-License-Identifier: AGPL-3.0-only
// The report form's fields as the API takes them (P3.13 part D), or what to say.
import {
  type ReportSharedContentInput,
  ReportSharedContentSchema,
  type UiLocale,
} from "@laganda/shared";

import { formText } from "./http.ts";

export function contentReportOf(
  form: FormData,
  locale: UiLocale,
): { body: ReportSharedContentInput } | { invalid: string } {
  const field = (name: string) => formText(form, name).replaceAll("\r\n", "\n").trim();
  const reason = field("reason");
  const text = field("text");
  const email = field("email");
  if (reason === "other" && !text) return { invalid: "shared_report_text_needed" };
  const body = { reason, locale, ...(text ? { text } : {}), ...(email ? { email } : {}) };
  const parsed = ReportSharedContentSchema.safeParse(body);
  return parsed.success ? { body: parsed.data } : { invalid: "invalid_input" };
}
