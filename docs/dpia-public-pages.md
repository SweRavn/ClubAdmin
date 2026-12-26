# DPIA: public club pages (P3.11)

Data protection impact assessment (GDPR Art. 35) for the clubs' public pages
(ADR 0077). Draft of 2026-12-24, written with part A (the site and who may be
shown); updated before part B (posts and pictures) and part C (the app) are
turned on.

**Status: approved by the maintainer on 2026-12-25 for part A** (section 9).
The hosted service still keeps the feature off (`FEATURE_PUBLIC_PAGES` is
`false` unless set) until the other points in section 7 are done. What parts B
and C add to this document is approved before those parts are turned on there.

**Who it is for.** Each club is the controller of what its page shows; the
hosted-service operator is the processor (`gdpr.md`). The operator provides
this assessment to help the clubs (Art. 28(3)(f)); a club that wants to show
people adopts it, adds its own facts (section 10) and keeps it with its record
of processing. Self-hosting organisations adopt it as controller. It is not
legal advice.

## 1. Why a DPIA

Information about **children** is made available to **an unlimited number of
people**, across many clubs, and cannot be called back from those who copied
it. Everything else in the product is shown to somebody who has logged in and
has a relation to the club.

## 2. The processing

| | |
|---|---|
| Purposes | The club presents itself: its teams, open places, results, events, public documents and whom to contact. Teams that want to may say who plays in them. |
| Data subjects | Players of all ages who (or whose guardians) said yes; leaders and officers who said yes to be a contact. Nobody else is named. |
| Data | **A child:** the first name, the team, a jersey number. **An adult player:** the full name, the team, a jersey number. **A contact:** the full name, the function, and the function's address and telephone, written by the club. |
| Never | Anything about a protected person, by either flag. Of children: family name, birth year or age of a person, portrait, statistics, and the name together with where and when the team will be. Of anyone: person IDs, login addresses, relationships. |
| Indirectly | A team's birth years ("födda 2017") say about how old the children named in it are. A result says how a team did, not a person. |
| Recipients | Everyone on the internet, search engines and archives included. |
| Processors | The hosting provider (EU). The pages load nothing from others, set no cookie, read none and count no visitors. |
| Location | Stored in the EU/EEA; read from anywhere. |
| Retention | Nothing is copied for the page: names are looked up at each request, or in an answer kept for at most 60 seconds, which a withdrawal ends at once. Consents: as in ADR 0041. A replaced logo's files are deleted by the worker. |

## 3. Legal basis

- **Names in squads and of contacts:** consent (Art. 6(1)(a)) for purposes of
  their own, `name_publication` and `contact_publication`, asked for only
  after the board's recorded decision. For children the country pack decides
  whose yes is needed (Sweden: below 13 a full guardian; 13 to 15 the child
  and a full guardian; from 16 the young person, and a full guardian may
  still withdraw until 18. Norway: both until 18).
- **Teams, results, events, documents:** the club's legitimate interest
  (Art. 6(1)(f)), without naming people.
- The exception for journalism is not relied on.
- **Is the consent free?** A family may feel that it has to. No is the
  default and leaves no trace, the text says that nothing changes for who
  says no, the club may not make it a condition, and the product offers no
  way to remind those who have not answered.

## 4. Necessity and proportionality

| Question | Answer |
|---|---|
| Why show children's names at all? | It is not needed for the club's page; results, times and open places work without. The maintainer decided that clubs may choose it (2026-12-24). It is therefore off at every step: the page, the item, the club's rule for squads (default none), the team's switch and each child's consent. The settings recommend adults only. |
| Why the jersey number? | It tells two children with the same first name apart without the family name. |
| Why birth years of a team? | A family looking for a team needs them. The year is the group's, never a person's. |
| Minimisation | Closed answers without IDs. The database function that gives the names (`app.publishable_people`) does not give a child's family name out at all. |
| Transparency | The consent texts say where it is shown, that everyone can read and copy it, and how to take it back, in words a 13-year-old understands. The page's own privacy page says who is responsible. |
| Rights | Withdrawal in one tap by the person or any full guardian, effective at the next request. After one guardian's no, the other cannot say yes. Access: consents are in "Download my data". |

## 5. Risks

Likelihood and severity before the measures (L: low, M: medium, H: high).

| # | Risk to the data subjects | L | S |
|---|---|---|---|
| R1 | Somebody who looks for a child finds the team, the club and the town | M | H |
| R2 | A child is met where the team trains, by somebody who learnt it here | M | H |
| R3 | A protected person, or that one is missing, can be read from the page | L | H |
| R4 | A family at risk without the protected flag says yes without seeing what it means | M | H |
| R5 | Pressure to say yes; a child who is not shown is noticed | M | M |
| R6 | Copies stay in search engines, archives and screenshots | H | M |
| R7 | A mistake in the code shows more than was meant | L | H |
| R8 | One parent says yes against the other's will | M | M |
| R9 | Mocking or pressure because of children's results | M | L |
| R10 | Somebody writes a child's name in a free text (about the club, a team's introduction, an event) | M | M |

## 6. Measures

| Risk | Measures (ADR 0077) |
|---|---|
| R1 | First name only, no portrait, no ages of persons; children's squads are never indexed (`noindex, noarchive`), are not in the site map, and link previews name nobody; a separate choice by club, team and family. |
| R2 | For a children's team names and coming times are alternatives: the stored choice `shows` and the database functions both refuse the combination. |
| R3 | Protected people are left out in the database, by either flag. The page does not say how many are missing. The count "2 av 10 visas" is given only to those who already see the whole team. |
| R4 | No is the default; the consent text says who should say no and how the protected flag is turned on. |
| R5 | No reminders, no list of who has not answered, no hint on the page. |
| R6 | The consent text and the setting that closes the page say so before the choice. Known collectors of training data are refused in `robots.txt`, which is a request and not a protection. |
| R7 | An anonymous request gets no tenant of its own: it can only call functions with a fixed owner that return ready-made answers. Tests ask the database as an anonymous visitor, walk every public answer of the demo data for IDs, birth dates, children's family names and login addresses, and test each switch alone. |
| R8 | After a guardian's withdrawal only that guardian can say yes again. |
| R9 | Results are off until the team turns them on; for teams with children under 13 the settings say what the sports confederation advises. |
| R10 | The form says not to write children's names. **Not checked by the product in part A**; the check of names typed by hand comes with part B. |

## 7. Residual risk and conclusion

R1, R4 and R6 remain. A first name, a team, a club and a town can be enough
for a person who already knows the child, and what has been read cannot be
taken back. For clubs that keep the default (no children's squads) the
design's judgement is that the residual risk is low. For clubs that choose
"Alla, även barn" it is medium: reduced, and carried by each family's own
informed choice. The design's judgement is that it is not high and that prior
consultation (Art. 36) is not required. The maintainer
approved this without conditions (section 9).

**Before the hosted service turns the feature on:**

1. The maintainer's approval of this document (done for part A, section 9).
2. A lawyer's reading of the consent texts, in Swedish and Norwegian.
3. For Norwegian clubs: a check of the age used (18, the stricter of NIF's
   figures).
4. The privacy notice of the service mentions the public pages.

**Updates required before:** posts and pictures (part B: who is in a picture,
hidden faces, reports, ageing), writing in the app (part C), addresses of the
clubs' own (P3.11b), sponsors (P3.12).

## 8. As built (part A, 2026-12-24)

See "As implemented" in ADR 0077. Not built in part A, and therefore not
covered by a measure yet: a way to report the page's content without a login,
and the check of names in free text.

## 9. Approval

| | |
|---|---|
| Approved by | The maintainer, as operator of the hosted service |
| Date | 2026-12-25 |
| Covers | Part A as on `main` (`fcb63a0`): the site and who may be shown |
| Conditions | None beyond points 2 to 4 in section 7 |

## 10. The club's part

| | |
|---|---|
| Club | |
| Teams that may show their squad (none, adults, all) and why | |
| The board's decision to ask for the consents (date, reference) | |
| Who looks after the page | |
| Reviewed by | |
| Adopted (date, decision) | |
| Next review (at most three years) | |

## 11. Part B: posts and pictures

**Status: approved by the maintainer on 2026-12-25**, with the judgements marked
**J1** to **J6**; the rest describes what was built. The hosted service keeps the
feature off until points 2 to 4 in section 7 are done.

**What is processed.** Match reports, blog posts and news: a title, a text and at
most ten pictures. The page shows the names of those who said yes (children:
first name), never who is in a picture or who wrote the post. Kept inside the
club: the writer, who is in each picture, who approved it, reports. New data
subjects: those who write (from 13), and opponents and spectators in pictures,
who have no account.

**Legal basis.**

- **J1.** Pictures where somebody can be recognised: consent of everybody in it
  (`photo_publication`, complete for their age as in section 3), asked of the
  register at every request. For opponents and spectators the club has to have
  their yes: somebody who may publish confirms it for each picture, and the
  product cannot check it.
- **J2.** The text of a post, and reports: the club's legitimate interest. A name
  in the text only with `name_publication`.

**Necessity.** Clubs publish reports with pictures today, in channels where nobody
asks those in them; here the question is part of sending. Who is in a picture is
stored because a withdrawal could not find the picture otherwise. Faces are not
recognised by machine, not even counted.

**Retention.** Children's names and pictures in posts: 12 months after publishing
(the club may choose 1 to 36; **J3**). A picture held back, and a post
withdrawn or never published: 30 days. A removed picture: its files at once.
Reports: 90 days, with nothing about who sent them.

**Risks and measures.** Likelihood and severity before the measures.

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R10 | A child's name typed in a free text | M | M | In posts and picture descriptions, the name of a member who may not be shown, contact details and personal identity numbers stop the text until somebody has read it. The club's own text, a team's introduction and events are still not checked. |
| R11 | A picture shows somebody who has not said yes, because the writer did not see them or answered wrongly | M | H | "Vem går att känna igen?" must be answered; one no holds the picture back; "Även andra" always waits for somebody who may publish; those picked and the guardians get a notice with a way to remove it; anyone can report without an account, and the picture is hidden at once. |
| R12 | A picture gives away a place, a time or a protected person through its metadata, file name or description | L | H | Made again from its pixels without metadata, the upload deleted; random file names; the description checked. A picture with a protected person in it is never shown. |
| R13 | A child writes something they regret, or is made fun of for it | M | M | Always read by an adult who may publish; the guardians get a notice; the writer is not named on the page; the child or a guardian takes it away with one tap; no comments and no likes. |
| R14 | That something is stopped tells the writer that somebody is protected | M | H | One text for every reason, and never a name: a no and a protected person look the same. On the page nothing shows that a picture is missing. |
| R15 | Pictures of children are copied and altered or misused | M | H | Children's posts and all pictures are `noindex`; they are taken away after 12 months; known collectors are refused. This makes it harder and does not prevent it. |
| R16 | Reports are used to have others' pictures taken away | M | L | At most five pictures a day in a club, never one that a leader has restored. A report of a post hides nothing. |

**Rights.** "Här syns du" lists the names, posts and pictures one is in, also for a
guardian, with one tap to take each away. Posts written, mentions and pictures
are in "Download my data"; erasure and merging cover them.

**Residual risk.**

- **J4.** R11 remains: a person answers who is in a picture, and can be wrong. The
  notices and the reports find it afterwards, not before.
- **J5.** R15 remains: what is on the internet can be copied and altered. The
  design's judgement is that the risk is medium for pictures where children can
  be recognised, low otherwise, not high, and that prior consultation (Art. 36)
  is not required.
- **J6.** Swedish clubs may show pictures of children on a standing consent;
  Norwegian clubs show none with children picked in them until a consent per
  picture exists ([#58](https://github.com/SweRavn/Laganda/issues/58)). The hosted service can choose the Norwegian rule for Sweden
  too (`childPictures: unavailable` in the country pack, and
  `app.child_pictures_shown`).

| | |
|---|---|
| Part B approved by | The maintainer, as operator of the hosted service |
| Date | 2026-12-25 |
| Covers | The judgements J1 to J6 |
| Conditions | None beyond points 2 to 4 in section 7 |
