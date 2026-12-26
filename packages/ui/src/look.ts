// SPDX-License-Identifier: AGPL-3.0-only
// The class names of links.tsx, on their own: client components take them from
// here, so that no link component comes with them into the browser.

/** The page's one main action. */
export const buttonClass = "btn btn-primary";
export const secondaryButtonClass = "btn";
/** A small action in a dense row (a chat message, a row in a form): no border, no underline. */
export const quietButtonClass = "btn btn-quiet";
/** What opens an editor or a form in place: `<summary className={openerClass}>`. */
export const openerClass = "btn opener";
/** What unfolds more to read, never a form. */
export const foldClass = "fold";
