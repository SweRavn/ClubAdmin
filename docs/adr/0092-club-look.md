# ADR 0092: A club can make Laganda look like the club

- Status: Accepted (2026-12-26)
- Prompt: [P3.32](../prompts/P3.32-club-look.md)

## Context
Laganda has a look of its own (docs/graphic-profile.md). The maintainer wants a
club to be able to replace it, so that its pages feel like the club's. The
public pages (ADR 0077) already let a club choose colours, a theme and a logo,
and compute colours that can be read whatever is chosen. The pages for
signed-in members and the app do not.

## Decision
1. **One look for each club**, used on its public pages, on its pages for
   members and in the app: one or two colours, a logo, a header style and,
   later, a header picture. It is set once. What a club has chosen for its
   public pages becomes its look.
2. **A new club starts with a variant of Laganda's look that suits what it
   does:** the mark in another colour with a small picture in its empty corner,
   a ball for sport, notes for music, a tent for scouting. It follows from the
   club's profile (ADR 0073) and can be changed for another variant. A club
   with no profile, or with several kinds, has Laganda's own lilac. A club that
   removes its own look goes back to the variant.
3. **The club chooses; the system keeps it readable.** The accent colour, the
   text on it and the dark theme are computed from the club's colours, with at
   least 4.5:1 for text and 3:1 for controls. The settings page says when a
   colour was adjusted. The club never picks text colours.
4. **Some things keep their colour in every club:** danger, warnings, protected
   identity, the test server's line and "viewing as". They mean something, and
   must mean the same everywhere.
5. **The look follows the club one is in.** With all clubs chosen, on one's own
   pages, in the help, for the operator and at login it is Laganda's. A member
   of two clubs sees by the colour which one they are in; the name is always
   there too, since colour alone says nothing to some.
6. **A person can turn it off** ("Use the same colours in all clubs"), for
   those who see badly or are used to one look.
7. **The app keeps its icon and name.** One app serves all clubs, and the
   stores allow one icon. Inside it, the club's colours and logo are used.
8. **Laganda is still named** in the footer, with the link to the source code.
9. **No code, style sheets or fonts from a club.** They could hide what matters
   or fetch from other servers. What can be chosen is a list that we test.
10. **Free for every club.** It costs nothing to run: the colours come with the
    list of clubs that every page already reads.

## Consequences
- Every colour on the web and in the app must come from the tokens. A test
  goes through random club colours in both themes.
- Colours can change while an app is offline: it uses the last it has seen.
- Groups and sections have no look of their own for now. A section of a club
  with several sports may want one; it would be this look with fewer choices.

## Alternatives
- *A look only on the public pages:* what we had; members spend their time in
  the other pages.
- *An app of its own for each club:* a store account, a review and a build for
  every club.
