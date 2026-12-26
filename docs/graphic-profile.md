# Graphic profile

Laganda's own look. A club can put its own in its place where members see the
club (ADR 0092).

## The mark

"Språnget": an L whose foot is also the bar of an A. White L, light lilac leg,
on lilac. The strokes are 8.5 of 64 thick. The L's angle has radius 1 inside
and 8 outside, the pointed corners 1.2 and all others 3. Decided 2026-12-26.

| Where                                        | File                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------- |
| Browser tab                                  | `apps/web/src/app/icon.svg`                                                         |
| Beside the name on the web                   | `packages/ui/src/brand-mark.tsx`                                                    |
| The app                                      | `apps/mobile/assets/icon.png`                                                       |
| Android: adaptive, one colour, notifications | `icon-foreground.png`, `icon-white.png`, `icon-notification.png` in the same folder |
| The login pages                              | `infra/zitadel/branding/logo.png`, uploaded by `auth:configure`                     |

The mark is drawn on a 64 × 64 square, and the drawing in `icon.svg` is the
original. Keep a margin of at least one tenth around it, never change its
proportions, and use the one-colour version (all white or all lilac) where
colours are few. A change of the app's icon needs a new build for the stores.

## The typeface: Figtree

All of Laganda is set in Figtree (decided 2026-12-26), a free typeface under the
[SIL Open Font License 1.1](https://openfontlicense.org), whose text lies beside
the font files. The product's name beside the mark is Figtree ExtraBold (800).
Headings are bold, buttons and the chosen tab semibold, running text regular.

The files come from our own server or lie in the app, so no font company learns
who uses Laganda. Figtree has the Latin letters; Greek, Cyrillic and Arabic names
are shown in the device's own typeface.

| Where                                                      | Files                          |
| ---------------------------------------------------------- | ------------------------------ |
| The web, also the clubs' public pages                      | `apps/web/src/fonts/`          |
| The small apps (tournament), with the colours and the mark | `experiments/tournament/look/` |

## The colours: "Syren"

| Name        | Light     | Dark      | Used for                                     |
| ----------- | --------- | --------- | -------------------------------------------- |
| Lilac       | `#7f5bb5` | the same  | the mark's background                        |
| Light lilac | `#dcc6f5` | the same  | the mark's leg                               |
| Accent      | `#7650ad` | `#cbb2f0` | buttons, links, the chosen tab               |
| Soft accent | `#f0e9fa` | `#32264a` | the background of what is chosen             |
| Text        | `#1d1626` | `#ece8f2` | text                                         |
| Quiet text  | `#5b5366` | `#b0a8bd` | explanations                                 |
| Yellow      | `#fff3cd` | `#3a2f0b` | what must be noticed, such as "answer today" |

Yellow against lilac is strong. It is for what a person must notice, never for
decoration. Red is only for danger and for protected identity.

Text has a contrast of at least 4.5:1 on every background it is used on. The
values are in `packages/ui/src/tokens.css` (web), `apps/mobile/src/theme.ts`
(app) and `infra/zitadel/laganda.json` (login): change all three together.

Emails are plain text and have no colours.
