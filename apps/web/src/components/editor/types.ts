// SPDX-License-Identifier: AGPL-3.0-only
// What the text editor's parts share (P3.28, ADR 0088).
import type { EmojiTexts } from "../emoji-picker.tsx";

export interface EditorTexts {
  toolbar: string;
  heading: string;
  subheading: string;
  strong: string;
  strongSign: string;
  em: string;
  emSign: string;
  bullets: string;
  numbers: string;
  undo: string;
  redo: string;
  link: string;
  linkAddress: string;
  linkText: string;
  linkWrong: string;
  linkRemove: string;
  picture: string;
  pictureChoose: string;
  pictureHelp: string;
  pictureKnown: string;
  /** Contains "{number}". */
  pictureNumber: string;
  pictureNone: string;
  pictureRemove: string;
  /** By the API's code. */
  /** One of them contains "{max}". */
  pictureErrors: Record<string, string>;
  alt: string;
  altMissing: string;
  insert: string;
  uploading: string;
  done: string;
  cancel: string;
  /** Contains "{max}". */
  tooLong: string;
}
export interface EditorPictures {
  /** Where an image is posted (`file`, `csrf`); answers `{ pictureId }` or `{ error }`. */
  upload: string;
  types: readonly string[];
  maxBytes: number;
  /** Those the texts can have already. */
  pictures: readonly { id: string; alt: string; src: string | null }[];
  /** How many the form can save. */
  max: number;
  /** What else to say where one is chosen. */
  rule: string;
}
/** The words, which are fetched with the editor. */
export interface Words {
  texts: EditorTexts;
  emoji: EmojiTexts;
}
export interface Shared {
  locale: string;
  /** The two headings' buttons, whose width is kept free for them. */
  headings: readonly [string, string];
  /** How to write when there is no editor. */
  hint: string;
  pictures: EditorPictures | null;
}
