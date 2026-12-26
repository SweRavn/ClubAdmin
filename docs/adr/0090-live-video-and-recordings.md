# 0090 — Live video and recordings

**Status:** Accepted (the maintainer's decisions of 2026-12-26; P4.1, not
built). Builds on ADR 0072 (match documentation, decision 9), 0022 (protected
identity), 0025 (authorization), 0047 (chat and children) and 0061 (pictures).

**Context.** A grandparent wants to see the match, and a coach wants to look at
it afterwards. Most of those filmed are children. Two authorities on the
matter have said what they think:
- **The Swedish sports confederation** (guidelines of 2025-09-02): clubs should
  in general not stream sport for children under 13, and for ages 13 to 19 only
  after careful consideration. It may be hard to say no, so the choice is not
  always real.
- **The Swedish data protection authority** (guidance of 2026-06-26, IMY-2026-9401):
  the organiser needs a legal basis. Consent given under social pressure is not
  valid, and guardians should always be asked for children under 13. In the
  balance of interests, the age, who can watch, and whether the film is also
  saved weigh heavily. *(Known to us from extracts; the whole text must be read
  before the DPIA is written.)*

**Decision.**

1. **Never open to the internet.** Watching needs an account, always. There is
   no public stream and no link that works by itself.
2. **The audience follows from where one starts.** From a match: those who may
   see the match. From a chat channel: its members. The person who starts sees
   the audience in words and can narrow or change it before the start, but
   only to people of the club or guests of that activity. The recording has
   the audience of the stream until somebody with the right changes it.
3. **Each group chooses who may film.** A standing setting of the group, not
   for one match at a time: only the leaders (the default), the leaders and
   those they choose, all adults in the group, or everybody, children too.
   The club can turn filming off, or set how far its groups may go. When a
   child films, a leader is told at once and can stop it.
4. **One stream in, many out, through a server of our own.** Not peer to peer:
   - a phone that sends to fifty people needs to send fifty copies, about 125
     megabits a second;
   - people who pass the film on to each other see each other's IP addresses,
     which is unacceptable for people with protected identity;
   - it uses the watchers' mobile data and battery;
   - the server needs a copy anyway, to save it.
   The saving would be small. A match of 90 minutes to 50 people is about 85 GB.
5. **MediaMTX** (MIT) receives, passes on and records, on a server of its own,
   so that a big match never slows down the rest. It asks our API whether each
   person may watch; the permission is short-lived and renewed while watching,
   so whoever loses it loses the picture within a minute. Players:
   `expo-video` in the app (MIT) and `hls.js` on the web (Apache-2.0), fetched
   when a film is opened.
6. **No to being filmed is respected before the start.** The existing purpose
   `streaming` is asked for. Before the start, the person who films sees
   whether somebody in the squad may not be filmed, and who has to be spoken to
   is shown to the leaders only, as "Ska inte filmas", never with a reason:
   protected identity looks the same as a no. The answer is per person and can
   be changed at any time without anybody being told.
7. **Laganda recommends, the club decides.** For groups under 13, filming is
   off, and turning it on shows the confederation's advice and asks the club
   to write down why. That is a recommendation of the country pack, not a lock.
8. **The other team.** Before the first stream of a match against somebody
   else, the person who starts confirms that the other team has been told and
   has not objected. Whoever is filmed can ask to have a recording taken away,
   also without an account.
9. **Recordings are kept 90 days** unless the club chooses otherwise; one can
   be marked to be kept longer, with a date. Taking down a film hides it at
   once and deletes it within 24 hours.
10. **A paid addition in the hosted service.** The entitlement `streaming` and
    the limit `streaming_hours` exist. It pays for what it costs, no more
    (D.1). A self-hosted server without the video server has no such function.

**Open until the DPIA is done:** the legal basis per age group; whether a
recording needs a separate answer from a live stream; what applies to the
other team's players. A lawyer reads the DPIA before the first real club films.

**Consequences.** One more server to run, watch and update. The app gets native
libraries, which need a new build in the stores. Someone can always film the
screen: the app says so to the person who starts, and promises nothing else.

**Alternatives considered.** *Peer to peer:* decision 4. *An external video
service:* less to run, but a sub-processor for films of children, and dearer
per match. *OvenMediaEngine:* built for low delay and changes the quality
itself, but AGPL and heavier; the next to try if one quality is not enough.
*LiveKit:* made for conversations between many, not for one to many.
