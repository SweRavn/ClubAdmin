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
   44 pt, a small control (the compact answer, the attendance marks) keeps
   it with a hit slop. Text scales with the system's font size; rows wrap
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
