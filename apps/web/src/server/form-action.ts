// SPDX-License-Identifier: AGPL-3.0-only
// The shape of a form action (posted form → API call → redirect), shared by
// actions.ts and the modules' own action maps (accounting-actions.ts).

export interface ApiCall {
  path: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Instead of `body`, for a call that follows another: made from its answer. */
  bodyFrom?: (answer: unknown) => unknown;
  /** Instead of `path`, in the same way; null: nothing to send. */
  pathFrom?: (answer: unknown) => string | null;
  /**
   * Where the page shows it when this call fails after one that was saved,
   * from the answer before it: not the form that would save that again.
   */
  failedAt?: (answer: unknown) => string;
}

/** A form that is not valid, with the code the page explains next to the field. */
export interface InvalidForm {
  invalid: string;
  /**
   * What is wrong per form field (P2.7c): the field's `name` and an error
   * code (`required`, `invalid_date`, `event_period_invalid`, ...), shown
   * next to the field.
   */
  fields?: Record<string, string>;
}

export interface FormAction {
  /**
   * The API call, or null if the form is not valid (then: back with
   * ?error=invalid_input), or `{ invalid: code }` for a specific reason.
   */
  call(form: FormData): ApiCall | readonly ApiCall[] | InvalidForm | null;
  /**
   * Where to go on success; `result` is the API's JSON body (or null) of the
   * last call, `answers` those of all of them.
   */
  done(form: FormData, result: unknown, answers?: readonly unknown[]): string;
  /**
   * The API answered without saving (P3.15: it says what saving would affect):
   * what was typed is kept, as after an error (forms in KEEP_VALUES_ACTIONS).
   */
  unfinished?(result: unknown): boolean;
  /**
   * The form field of each request body field the API may refuse (P2.7c),
   * where the names differ (`startsAt` → `startDate`); others keep their name.
   */
  apiFields?: Record<string, string>;
}
