# Feedback (experiment)

A small app for feedback between leaders and players during a session, a camp
or a programme. Every player gets a QR code to a chat of their own with the
session's leaders, on their phone. Leaders can take a picture of a moment and
send it with a text. No accounts, and everything is deleted after 10 days;
the report (a PDF) is what remains.

Plain JavaScript, no build step, no dependencies. It runs in the same server
as the tournament ([`../tournament`](../tournament/README.md), "Standalone
server"), so installing and updating is described there and one command does
both.

| Path | What |
|---|---|
| `/feedback` | a new session, and those opened in this browser (`start.html`, `start.js`) |
| `/feedback/<id>` | a session (`session.html`, `session.js`) |
| `/api/feedback/…` | the API (`api.mjs`) |

Run it locally: `node experiments/tournament/server/server.mjs` (port 8080,
data in `./data`), then open http://localhost:8080/feedback. The clipboard and
"Dela eller skicka" need HTTPS or localhost. Test:
`node --test experiments/feedback/*.test.mjs`.

## Links and who sees what

The keys travel in the link's #fragment and in the `Authorization` header,
which Caddy leaves out of its access log. They are never part of an address
that a server sees.

- **Leaders** (`#key=<key>`) see and change everything. All leaders use the
  same link and write the name that players see beside their messages. The key
  is taken out of the address bar, so that sharing the page's address does not
  share it; the leaders' link is copied under "Inställningar".
- **A player** (`#player=<id>.<key>`, an HMAC of the leaders' key) gets their
  own name, chat and pictures, and the session's name and date. A player
  writes text, not pictures, and can delete what was written with the link.
  The key stays in the address: a bookmark must open the same chat.
- **Without a key** nothing is shown, not even that there are players.

The server enforces this for every request, picture and live stream.

A player's link works on several phones at once, so a parent can scan the same
code and follow the chat. The start page, the QR codes and the player's page
say so, and the start page recommends at least two leaders with the leaders'
link. That follows Laganda's rule that no adult is alone with a child in a
chat (ADR 0047), but here it is advice: nothing enforces it. A link that has
reached the wrong person can not be changed; remove the player and add them
again (the chat is lost, so make the report first).

## Life

Exactly 10 days from when the session was made (`LIFE_DAYS`), however much it
is used; both pages show the time. A leader can delete a message, a player
with their chat, or the whole session at once. The time is checked at every
request and every second, and the disk is searched at start and every hour,
also for sessions whose file can not be read (the time is in the directory's
name). A browser forgets a session when it is told that it is gone, or when
the start page is opened after its time.

Backups of the server's volume live longer than 10 days unless they are
deleted too: leave out the `feedback` directory, or keep such backups for less.

## Messages and pictures

- A message gets its ID in the browser and waits there (IndexedDB) until the
  server has answered, also over a reload. The server knows an ID it has seen,
  so a message is never stored twice, and one that was deleted does not come
  back. The time shown is when the server got it.
- A picture is drawn anew in the browser at most 1280 px wide and high, which
  removes the camera's data such as the place. The server takes JPEG only,
  walks through its parts (`jpeg.mjs`) and leaves out everything that does not
  draw the picture. Picture and text are one request: both arrive or neither.
- Live over server-sent events. A phone that comes back says what it had last
  and gets everything again only if it missed something.
- "Olästa" counts messages from players not yet opened in that browser.

## The report

`report.js` makes the PDF in the browser without a library: A4 pages drawn one
at a time on a canvas (so any alphabet and emoji look right), the photographs
put in as they are, and the text once more, invisible, so that it can be
searched and copied. Leaders get an overview and every player on a new page
(with bookmarks), or one player; a player gets their own. Session name and
date are at the top of every page. The PDF has no structure tags, so a screen
reader reads its text but knows no headings.

## Limits

100 players, 3000 messages of 1000 characters and 400 pictures (1.5 MB each,
150 MB together) per session; 1000 sessions (`FEEDBACK_MAX_SESSIONS`) and
5000 MB for all of them (`FEEDBACK_MAX_MB`). Per address: 30 new sessions an
hour, 600 changes and 3000 requests a minute; a whole team may sit behind one
address.

On the disk (`DATA_DIR/feedback`): one directory per session,
`<created>-<id>`, with `session.json` and one file per picture. Texts are
written within a second.

## Personal data

First names or nicknames, chats and pictures, often of children. The start
page says: write first names, ask before taking a picture, all leaders see all
chats, everything is deleted after 10 days. The logs hold session and player
IDs only. The report is a file of its own: whoever downloads it is responsible
for it.
