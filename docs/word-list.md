# Word list

One word per thing, in every text people read: the web, the app, emails,
notifications, help pages and demo data. Code keeps its own names (`club`,
`chat`, the permission `club.channels.create`); they are not shown to anyone.

`packages/i18n/src/words.test.ts` fails when a word in the last column is used
in a message, a help page or an automation that comes with the product.

| Thing | Svenska | Norsk (bokmål) | English | Not used |
|---|---|---|---|---|
| The organisation people are members of | förening | klubb | club | sv: klubb |
| A place to write to each other | chatt | chat | chat | sv, nb: kanal; en: channel |
| The chat a group always has | gruppens chatt | gruppens chat | the group's chat | sv: standardkanal |
| All one's own chats | Mina chattar | Mine chatter | My chats | sv: Mina kanaler |
| What one writes to a group's leaders | Skriv till ledarna | Skriv til lederne | Write to the leaders | |

## Swedish grammar
"Klubben" was a common-gender word and so is "förening": *en förening,
föreningen, föreningar, föreningarna; föreningens*. In compounds the word
gets an *s*: *föreningsadministratör, föreningssida, föreningskläder*.
"Chatt": *en chatt, chatten, chattar, chattarna*.

## Where the old words stay, and why
- **Search words** (`functionSearch.items.*.words` and `keywords:` in help
  pages): somebody who searches for "kanal" or "klubb" must find the page.
- **Consent texts that have been released** (`consentTexts.*.v1`): what
  somebody agreed to is never edited (ADR 0041). The next version of a text
  uses this list.
- **Names**: a club called "Strandvikens Volleybollklubb" and a house called
  "Klubbstugan" are names. Clubs write their own texts as they like.
- **Norwegian**: "klubb" is the everyday word there.

## Adding a word
Add a row here and, when a word must not be used, a line in `NOT_USED` in the
test. An exception goes in `ALLOWED` there, with its reason. More words are
gathered in part E of [P3.33](prompts/P3.33-easier-web.md).
