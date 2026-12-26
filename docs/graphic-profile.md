# Graphic profile

Laganda's own look. A club can put its own in its place where members see the
club (ADR 0092).

## The mark
"Språnget": an L whose foot is also the bar of an A. White L, light lilac leg,
on lilac. The strokes are 8.5 of 64 thick. The L's angle has radius 1 inside
and 8 outside, the pointed corners 1.2 and all others 3. Decided 2026-12-26.

| Where | File |
|---|---|
| Browser tab | `apps/web/src/app/icon.svg` |
| Beside the name on the web | `packages/ui/src/brand-mark.tsx` |
| The app | `apps/mobile/assets/icon.png` |
| Android: adaptive, one colour, notifications | `icon-foreground.png`, `icon-white.png`, `icon-notification.png` in the same folder |
| The login pages | `infra/zitadel/branding/logo.png`, uploaded by `auth:configure` |

The mark is drawn on a 64 × 64 square, and the drawing in `icon.svg` is the
original. Keep a margin of at least one tenth around it, never change its
proportions, and use the one-colour version (all white or all lilac) where
colours are few. A change of the app's icon needs a new build for the stores.

## The variants
A new club has the mark with a small picture in the corner and a colour of its
own, after what the club does. The club keeps it until it chooses its own look
on "Föreningens utseende" (P3.32), where it can also choose any of the others.

| Variant | Colour | Leg | Picture | From the start for |
|---|---|---|---|---|
| `general` | `#7f5bb5` | `#dcc6f5` | none | clubs of no particular activity |
| `sport` | `#2f74a8` | `#b9dcf5` | ball | sport |
| `music` | `#a04d7c` | `#f7c6dd` | notes | music |
| `scouting` | `#3f7d54` | `#c2e6c5` | tent | scouting |
| `outdoors` | `#5b7a34` | `#dbe8ae` | tree | – |
| `water` | `#22808a` | `#b3e6e4` | waves | – |
| `winter` | `#4b6fb8` | `#cfe0fb` | snowflake | – |
| `dance` | `#b5506a` | `#fbcbd3` | flower | – |
| `culture` | `#8a4a9c` | `#ecc8f3` | mask | – |
| `games` | `#5a5fb0` | `#cdd0fa` | pawn | – |
| `local` | `#a85f3c` | `#f8d3bb` | house | – |
| `animals` | `#7d6a45` | `#ebdcb6` | paw | – |

The drawings are in `packages/shared/src/look/drawings.ts`, and the web
(`packages/ui/src/brand-mark.tsx`) and the app
(`apps/mobile/src/components/club-mark.tsx`) draw them from there. A club with
colours of its own gets its variant in them, and in the light and dark themes
`packages/shared/src/look/colours.ts` computes the colours of buttons, links
and lines so that they can be read.

## The typeface: Figtree
All of Laganda is set in Figtree (decided 2026-12-26), a free typeface under the
[SIL Open Font License 1.1](https://openfontlicense.org), whose text lies beside
the font files. The product's name beside the mark is Figtree ExtraBold (800).
Headings are bold, buttons and the chosen tab semibold, running text regular.

The files come from our own server or lie in the app, so no font company learns
who uses Laganda. Figtree has the Latin letters; Greek, Cyrillic and Arabic names
are shown in the device's own typeface.

| Where | Files |
|---|---|
| The web, also the clubs' public pages | `apps/web/src/fonts/` |
| The app | `apps/mobile/assets/fonts/` (static files), `app.config.ts`, `src/components/text.tsx` |
| The small apps (tournament), with the colours and the mark | `experiments/tournament/look/` |
| The login pages | `infra/zitadel/login-image/fonts/`, put in place by `patch.mjs` there |

## Sizes
| Text | Computer | Phone (narrower than 640 px) |
|---|---|---|
| The page's title (`text-2xl`) | 28 px | 22 px |
| Section (`text-xl`) | 22 px | 19 px |
| Smaller heading (`text-lg`) | 18 px | 17 px |
| Running text | 16 px | 16 px |
| Explanations, buttons (`text-sm`) | 14 px | 14 px |
| The smallest (`text-xs`) | 12 px | 12 px |

They are set once, in `packages/ui/src/tokens.css`, in rem, so that they follow
the reader's own text size; a page never sets sizes of its own for a phone.
Nothing one reads is smaller than 12 px (the initials in a person's picture are
decoration beside the name). A field to write in is at least 16 px on a phone:
an iPhone enlarges the whole page for a smaller one (`globals.css`). The app
has its own, denser sizes (`apps/mobile/src/theme.ts`).

## The colours: "Syren"
| Name | Light | Dark | Used for |
|---|---|---|---|
| Lilac | `#7f5bb5` | the same | the mark's background |
| Light lilac | `#dcc6f5` | the same | the mark's leg |
| Accent | `#7650ad` | `#cbb2f0` | buttons, links, the chosen tab |
| Soft accent | `#f0e9fa` | `#32264a` | the background of what is chosen |
| Text | `#1d1626` | `#ece8f2` | text |
| Quiet text | `#5b5366` | `#b0a8bd` | explanations |
| Yellow | `#fff3cd` | `#3a2f0b` | what must be noticed, such as "answer today" |

Yellow against lilac is strong. It is for what a person must notice, never for
decoration. Red is only for danger and for protected identity.

Text has a contrast of at least 4.5:1 on every background it is used on. The
values are in `packages/ui/src/tokens.css` (web), `apps/mobile/src/theme.ts`
(app, with `PRODUCT_LOOK` in `packages/shared/src/look/colours.ts`) and
`infra/zitadel/laganda.json` (login): change all of them together; tests
compare the first three.

Emails are plain text and have no colours.
