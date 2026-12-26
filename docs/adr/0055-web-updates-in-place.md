# 0055 — The web app updates in place; one tap for a single choice

**Status:** Accepted (decided 2026-11-19; built in P2.7b)

**Context.** The web app's forms post to a BFF action
(`apps/web/src/app/actions/[action]/route.ts`), which calls the API and
redirects; the browser then loads the whole page again. That made every
form work without client JavaScript, but every change, however small,
reloads the page: the scroll position jumps, open sections close, focus is
lost, and a list of answers needs one reload per row. Answering an
activity on its page also needs two steps (pick "Kommer", then "Spara
svaret"), while the mobile app answers with one tap. About 190 actions on
90 pages and components work this way.

**Decision.**

1. **Change in place.** When an action changes something on the page the
   user is on (an answer, a mark, a setting, a toggle, a row added to or
   removed from a list, a status), only that part of the page changes: no
   full reload, the scroll position, focus and open sections are kept, and
   the result (the new state, or an error next to the control) is
   announced to screen readers (`aria-live`).
2. **Navigate only to go somewhere else.** A full page change is right
   when the action leads to another resource: creating something opens it,
   deleting the resource the page shows goes back to its list, logging in
   or out, leaving a club. Then the browser loads that page (so the whole
   frame, the bell's count included, is current there).
3. **One tap for a single choice.** Where the user picks one of a few
   values (coming / not coming, present / absent, a yes/no setting, a
   status), the tap saves it. Free text that goes with it (a note to the
   leaders) is optional and saved on its own (its own button, or when the
   field loses focus), never needed to save the choice. Web and mobile
   behave the same.
4. **Optimistic where it is safe.** A single choice shows its new value at
   once and is rolled back with an inline error if the API refuses it
   (as the mobile app does). Actions with consequences (money, deletion,
   locking, erasure, permissions) wait for the API and keep their
   confirmation step.
5. **Progressive enhancement stays.** Forms keep posting to the same BFF
   actions and still work without JavaScript (and for the end-to-end tests
   that need it). With JavaScript, one shared client component (an
   enhanced `ActionForm`) submits with `fetch` (CSRF token as today, the
   action answering JSON when asked), then fetches the current route's
   server components again (`router.replace` without scrolling and
   `router.refresh()`, the frame included) or loads the other page, so
   pages need no per-action client code. It is loaded on demand
   and counted in the initial JavaScript budget (ADR 0027).
6. **Unsaved changes ask first** (P2.7b). A form where several fields are
   typed (an event, an activity, a series, an announcement, a duty shift,
   a role) opts in with `ActionForm guard` (`GuardedForm` for a plain GET
   form): leaving it with changes gets the browser's prompt on unload and
   an in-app dialog for links inside the app. A new event also keeps what
   was typed as a draft (`ActionForm draft`): in the browser's
   `localStorage`, per person and form, never on the server, offered again
   ("Fortsätt på utkastet" / "Börja om") and removed when the form is
   sent. Server-side drafts (`status = 'draft'`, the same draft on every
   device) would need a migration, history and audit; they are left until
   users ask for them.
7. **Rules for new code.** A new form uses the shared component; its kind
   follows from where the action's `done()` leads: back to the same page is
   in place, another page navigates (rule 2). A review
   rejects a form that reloads the page for a change on the same page, and
   a single choice that needs a separate "Save".
8. **Pages arrive whole** (issue #56, 2026-12-25). No `loading.tsx` and no
   `<Suspense>` around what the server renders: React streams such a part
   hidden and a script moves it into place, so without JavaScript the page
   stayed at "Laddar…", its forms out of reach, which broke rule 5. It also
   answered 200 for a page that does not exist or that redirects, as the
   status was sent before the page had been read. A page reads
   its data in parallel and is sent when it is ready. Links are ordinary
   `<a href>`: until the next page answers, the current one stays and the
   browser shows its own progress, so there is no loading indicator of our
   own. A component loaded on demand in the browser (the emoji panel) may
   still have a fallback. What remains: where a page itself answers 403 or
   404 (`forbidden()`, `notFound()`), Next.js leaves the text to the
   browser, so without JavaScript that page is empty, with the right
   status. `e2e/no-javascript.spec.ts` opens pages and sends
   a form with JavaScript off, and a unit test keeps the boundaries out.

9. **Nothing typed is lost while the page starts or a form is sent**
   (2026-12-25). A form that is sent before the page's scripts have started
   would load the page again and empty its other forms. A small script in the
   HTML (`early-submits.tsx`, with the page's CSP nonce) holds the send until
   the form's own code is there, at most 15 seconds, then it is posted as
   without JavaScript. What was typed before that counts as unsaved. While a
   form is being sent, a link inside the app waits for the answer: it is
   followed when the form is saved; if it was not, the page stays with the
   error and what was typed. Closing the tab meanwhile asks (`guard`).
10. **It shows when something is saved** (2026-12-25). A message at the top
   of the page is easy to miss, so the control itself answers, the same way
   everywhere, in the shared component (`enhanced-form.tsx`):
   - An editor opened with a button ("Ändra") closes when it is saved. The
     button is back in its place with the new values shown, has the focus,
     and "✓ Sparat" stands beside it. The mark goes when something is
     changed or opened again.
   - A form that is always there rests: its save button is an outline until
     something differs from what is saved, and again once it is saved, with
     the mark beside it. A resting button can still be pressed.
   - The result is read out through one live region (`announce.ts`).
   - When it was not saved, everything stays open with what was typed and
     the error (rule 9). The same goes for what was typed while it was being
     sent.

   An editor built up in steps stays open: `data-stays-open` on its
   `<details>`. So does one where a single button beside the edit was used
   ("Dela"), a choice by rule 3. Which actions change something that has a resting state is
   listed in `apps/web/src/server/edit-forms.ts` (`EDIT_ACTIONS`); a unit
   test fails for a new action that sounds like an edit until it is listed
   there or, with the reason, in `NOT_EDITS`. The app does the same with
   `EditButton`, `SaveButton` and `SavedMark` (`components/form.tsx`); an
   edit on a screen of its own goes back to what was edited. Without
   JavaScript the page is loaded again with its message, as before.
11. **What people hand on can be copied** (2026-12-25). A link, a code, an
   address, an account or a reference number that someone sends on or types
   in elsewhere has the copy button beside it: two overlapping squares, a
   tick and "Kopierad" (read out) when done, without moving anything. The
   web has `Copy` (`components/copy.tsx`), the app `Copyable`
   (`components/copy-button.tsx`). It copies only what the page already shows
   that person, never for a person with protected identity, and it is not
   there where it cannot work (no JavaScript, no clipboard).
12. **The look says what happens** (2026-12-26). The same kind of thing looks
   the same everywhere:

   | Look | Meaning | Examples |
   |---|---|---|
   | Tabs below the heading | to another part of the same thing | Activities, Members, Money |
   | Button | does or begins something; at most one filled on a page | New activity, Save |
   | Row with an arrow | choose in a list; the whole row can be pressed | Administration, My profile, the team's cash desk |
   | "Mer" menu | what one seldom does | History |
   | Underlined text | only links inside a text or among facts, and people's names | "the club's rules for fees" |

   And what follows from it: a name with an arrow (`GoLink`) is the row of a
   table or a tree, where the whole row cannot be pressed; pills (`Choices`)
   choose what the list below them shows; a small button without a border
   (`quietButtonClass`) is for dense rows, such as a chat message; a button
   with a small triangle (`openerClass`) opens an editor in its place;
   "‹ name" (`BackLink`) leads to what a page belongs to where the
   breadcrumbs do not.

   Everything with parts has the same top (`PageHeader`): its name, one line
   of facts, the buttons and "Mer" to the right, the tabs below. The parts of
   an activity, a series and an event are in `thing-header.tsx`, a group's in
   `group-header.tsx`, a club's (which are also its entries in the main menu)
   in `sections.ts`; each shows only what the person may open. A new page
   gets its place there, not a link of its own on another page. On a phone
   the tabs and the menu scroll sideways within themselves, never the page,
   and start with the current one in view. "Mer" is the browser's own
   popover, so all of it works without JavaScript.

   The looks are in `packages/ui/src/links.tsx` and `links.css`. The lint
   rule `laganda/navigation-look` refuses an underline or a hand-made button
   anywhere else; the public club pages keep the club's own theme.
13. **On a phone: one row at the top, four places at the bottom** (2026-12-26,
   P3.33 part B). The top bar took 290 to 340 px of a phone's 740, and the
   whole screen with large text. Below 40rem (640 px):

   - The top bar is one row: the mark, the club, search, notifications and the
     account. Search is a button that opens over the row. It is the same field
     as on a computer, so it also works before and without the page's scripts.
   - A bar at the bottom is always in view: Home, Chat, Notice board and More
     ("Mer"), as in the app. "Mer" opens the rest as a sheet in two groups,
     one's own and the chosen club's under its name, and below them whom one
     views as. It is marked when the page is one of those in it.
   - While one views as somebody, the line that says so stays at the top.

   The limit is 40rem because the menu's two rows wrap above it, and below it
   scrolled sideways with half of the menu out of sight.

   There is one menu, not two: the sheet is the computer's `<nav>` itself, a
   `popover` that stands open in the top bar on a wide screen (`app-frame.tsx`,
   `PhoneBar` in `links.tsx`, `frame.css`). The browser opens it, closes it
   with Escape or a press beside it and gives the focus back, so there is no
   script of ours. A browser without popovers keeps the computer's frame. The
   bar is `sticky` at the end of the page, not `fixed`: it has room of its own
   there, so it never covers the footer, and in a window lower than 430 px (a
   keyboard is up) it waits at the end. A new page gets its place in
   `sections.ts`, or in the list of one's own in `app-frame.tsx`, and is then
   in both. Something of a page's own that sticks to the bottom needs
   `bottom: var(--phonebar)`; there is none today.

   The number of unread chats, which the app shows, is not there: the frame
   does not read it, and it would cost every page a request.

**Consequences.** One client component and a JSON answer from the BFF
action route; Playwright tests check that the page did not reload (a marker
in `window` survives) and that focus stays. Error codes keep coming from
the API's problem details and are shown next to the control. Pages that
render state from query parameters (`?saved=1`, `?error=`) keep doing so
for both paths; with JavaScript the query changes without a reload.

**Field errors (P2.7c).** A form that comes back invalid says what is
wrong next to each field: the action route adds the failed form's action
(`invalid`) and each field's code (`fields=name:code;…`) to the address,
from the action's own checks (`InvalidForm.fields`) and from the API's
validation issues (`errors[].path`, mapped to the form's names with the
action's `apiFields`) or a domain code about one field. `ActionForm`
turns the codes of its own action into messages (`fieldErrors.<code>`,
else the error's own text); with JavaScript the form marks each field
(`aria-invalid`, the message after it, `aria-describedby`) and focuses the
first; the summary at the top says how many fields are marked. Codes and
field names only, never values.

**Taps and errors where one is (P3.33, 2026-12-26).** Rule 4 was promised for
answers and not kept on the web. Now:
- A choice's button with `data-now` (`TapChoice`, the answer buttons) shows as
  chosen at once. A tap while the last one is sent is sent after it. If it is
  not saved, the choice goes back and the message stands by the button.
- A link, or a form that loads another page (whom one views as), waits until
  what is being sent is saved.
- Attendance is saved tap by tap (`attendance-form.tsx`): one request at a
  time, in order, the last mark per person; what is left is sent when the page
  is closed. After the club's lock a correction is a form with a reason and a
  save button. Without JavaScript attendance is a form with a save button.
- The page's error (`FormError`) is moved to the button that was pressed, on
  every page, and read out there. Without JavaScript it stands at the top.
- A form whose saving always needs a second factor says so before it is filled
  in, to whoever has logged in without one. The API's document marks such
  endpoints (`x-second-factor`); the web's list is
  `server/second-factor-actions.ts`, compared with it by a unit test.

**Short forms (P3.33 part D, 2026-12-26).** A form shows first what nearly
everyone fills in, and only what the choices made need:
- The rest is in one `<details>`, "More choices" (`ActivityFields`). It is
  open from the server when something in it is not the default, and opens by
  itself when a field in it is refused, by the browser or the server.
- Fields for one choice only (a match, one kind of repetition, "another
  place") are hidden with CSS `:has()`, written so that a browser without it
  shows them all. They stay in the form, and the server action, not the
  browser, drops what the choice does not use. No script, no new requests.
- A new activity starts with the kind the group added last by itself (not a
  series or a programme), else practice (`GET
  /groups/{id}/activity-defaults`).
- What one comes to a page to do is in the menu by its heading; for an
  activity "Change" and "Cancel". They open at the top of the page
  (`?edit=1`, `?cancel=1`), so they work without JavaScript. While one
  changes the activity, the page's other forms are left out.
- An action that tells others says so before it is done: cancelling says how
  many people are told (`GET /activities/{id}/cancellation`), a count and
  never who, by the rule the notice itself follows.
- "Change role" stands by the member's name and opens where it is pressed.
