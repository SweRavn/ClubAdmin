# 0059 — The app's layout and density

**Status:** Accepted (2026-11-30, P3.1).

**Context.** The app's layout was generous everywhere (screen padding
16 pt, 20 pt between sections, rows with 8 pt padding, body text 16 pt) and
font sizes were literals in about twenty places. The schedule, rosters and
attendance needed much scrolling; the maintainer asked (2026-11-30) for a
more compact app. Touch targets (44 pt) and the system's font size must not
suffer, and some users prefer the roomier layout.

**Decision.**
1. **Two densities** in the theme, "compact" (the default) and
   "comfortable" (the earlier values): spacing steps (4 pt each, 3 pt from
   the second step when compact), the screen's padding (12/16), the gap
   between sections (12/20), a row's vertical padding (4/8) and a type
   scale (title, h1, h2, body, small, tiny; body 15/16). Screens take
   every size from `useTheme()`; a unit test fails on a font-size literal.
2. **Touch targets stay 44 pt** in both: a row keeps a minimum height of
   44 pt, a small control (the compact answer) keeps
   it with a hit slop; the attendance marks are 44 pt high themselves
   (P3.34). Text scales with the system's font size; rows wrap
   instead of truncating.
3. **The choice is kept on the phone** ("Visning: Kompakt/Luftigt" in
   Settings, MMKV), not on the account: a phone and a tablet may want
   different densities, and the web has its own layout.
4. **Sections can fold away**: a tap on the title, an optional summary
   (counts) next to it, `expanded` for screen readers; the state is kept on
   the phone by a fixed key where it helps (never personal data).
5. **Swipe and long-press** only for a row's one main action, with two
   actions at most (answer "Kommer"/"Kommer inte", attendance
   "Här"/"Borta"): swipe right runs the first, left the second, a
   long-press opens a menu with them, and both are accessibility actions on
   the row, so nothing needs a gesture. The swipe uses
   `react-native-gesture-handler`'s Reanimated swipeable, already shipped
   with the app.

**Consequences.** Lists show about half again as many rows per screen.
Every new screen uses the theme's tokens (the test enforces font sizes;
reviews the rest). Swipe actions are an addition, never the only way.

## As implemented (P3.1, 2026-11-30)

- `theme.ts`: `density`, `space`, `layout` (screen, sections, rowPadding)
  and `type` per density; `DensityProvider`/`useDensity` read and keep the
  choice in the app's settings (MMKV, `density`). `Section` takes
  `collapsible`, `summary` and `storageKey` (`collapsed.<key>`); `Row`
  takes `actions` (at most two) and `actionsTitle`, wrapped in a
  Reanimated swipeable under the app's `GestureHandlerRootView`.
- The schedule: the kind on the second line, the answer as a small
  control (32 pt high with a 6 pt hit slop above and below); a row with one
  person to answer for, before the deadline, answers with a swipe or a
  long-press (`useAnswer`, through the outbox).
- Attendance: one line per person with "Här/Borta/Anmält", a swipe right
  for "Här" and left for "Borta" (each saved at once since P3.34), the
  sections' counts next to their titles; the leaders' section remembers
  being folded.
- The activity: the leaders' list and the leaders' answers fold (the latter
  with counts, its rows answer with a swipe); a group's owners and leaders
  fold and remember it.
- Maestro `22-compact.yaml` swipes an answer, folds the leaders and takes
  screenshots of both densities (`compact-screens/` in the "maestro-report"
  artifact, now uploaded on every run).
