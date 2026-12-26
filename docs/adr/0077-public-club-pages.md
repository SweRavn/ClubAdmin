# 0077 — Public club pages: marked, moderated, consented, and gone at once

**Status:** Accepted (the maintainer's direction of 2026-12-24). The points
marked _chosen here_ are the design's own and can be changed before the part
that builds them. Built in P3.11. Builds on ADR 0022 (person visibility),
ADR 0041 (consents), ADR 0049 (public documents), ADR 0061 (pictures) and
ADR 0072 (matches). P3.11b (club addresses) and P3.12 (sponsors) build on it.

**Context.** A club wants a website that keeps itself up to date: its teams,
open places, results, news, and what the teams want to tell. Everything
Laganda has shown so far was shown to somebody logged in. A public page is
read by anyone, copied by search engines and archives, and most of those it
is about are children. The maintainer decided:

- the page is off until the club turns it on, with a preview;
- people are shown only when they have said yes, protected people never;
- any team may show its squad, children's teams too, if the club allows it;
- teams may also show results, blog posts by players and other things, and
  both the club and the team mark what is public;
- pages build themselves from ready-made themes and templates;
- a short match report with a picture, written in the app's match module, is
  published by itself.

The Swedish Sports Confederation (RF) recommends a guardian's consent for
publishing pictures of children under 16, says that from 16 a child may
consent if they understand what it means, and that anything the person shown
finds offensive is removed at once
([Barns personuppgifter](https://www.rf.se/bidrag-och-stod/personuppgifter/hur-paverkas-idrotten/barns-personuppgifter),
[Riktlinjer för bildhantering](https://www.rf.se/download/18.63a6ad3f1840d916a20ddd/1666709145774/Riktlinjer%20f%C3%B6r%20bildhantering%20inom%20idrottsr%C3%B6relsen.pdf)).
Its guidelines on
[streaming](https://www.rf.se/download/18.17c5deb319909b475bc2be91/1756909806301/Riktlinjer%20vid%20streaming%20av%20barn-%20och%20ungdomsidrott.pdf)
(2025) name the risks of exposure: bullying, revealed protected identities,
pressure on results, and that families find it hard to say no. The Norwegian
confederation (NIF) asks for the consent of both the child and the guardians,
under 18 on its
[guidelines page](https://www.idrettsforbundet.no/tema/retningslinjer/retningslinjer-for-publisering-av-bilder-og-film-av-barn/)
(15 in other texts of its own), and for each picture separately. RF gives no
advice about children's names that we found.

**Decision.**

## What can be public

1. **A registry of public items.** `PUBLIC_ITEMS` in `packages/shared` lists
   what can be shown: its key, its level (club or group), its default, the
   permission to mark it, its rule for children and whether search engines
   may index it. Each module that owns such data registers a
   `PublicContentProvider` (as `OutstandingObligations`, ADR 0041) that
   returns a **public projection**: a closed schema with no person IDs and no
   field that is not meant to be read by everyone. The public pages module
   reads no other module's tables. A new item (a cup, a repertoire, a sponsor)
   is a registry entry and a provider.

2. **Four switches, all needed.** Something is shown when
   1. the club's page is on,
   2. the club allows the item (for team items: allows teams to show it),
   3. the team has turned the item on, and
   4. the thing itself is public: a post is published, a document's audience
      includes `public`, an event is marked, a result is not hidden.
   People then pass decision 4 as well. Every switch is off by default,
   except that turning the page on starts with the club's name, its text, its
   groups and a function address (_chosen here_). Events and results keep
   their mark in `public_marks`, so that their own modules need no columns.

3. **Squads.** The club's setting `public_squads` is `none` (default),
   `adults` or `all`. Under `all` a children's team may show its squad. The
   team then turns it on itself. Leaders see "7 of 14 are shown", and nothing
   on the page says that someone is missing or how many.

## Who can be shown

4. **One function decides, at the moment of reading.** `PublicPersonPresenter`
   (next to `PersonPresenter`) is the only way a person reaches a public
   response. It shows a person only if all of this holds now: not protected
   (either flag), a member (or a leader or office-holder) of the club, an open
   consent for the purpose, complete for their age (decision 5). It returns a
   name as it is to be shown, and for squads a jersey number: **never an ID, a
   birth year, an age, a relationship or a contact detail**, other than those
   of decision 6. The same rule in SQL (`app.publishable_people`) is what the
   queries join, so a forgotten check shows nobody. An unknown birth date
   counts as a child.

5. **Publication has purposes and an age of its own.** Two purposes join the
   consents, both inapplicable to protected people:
   - `name_publication`: my name in my teams' squads, with what I write, and
     when I am mentioned;
   - `contact_publication`: my name, my role and the contact details I choose,
     as one of the club's contacts (adults only).

   `photo_publication` stays as it is; its text already covers the club's
   website and says that names need a consent of their own. The country pack
   gets `publicationAge`: 16 in Sweden (RF), 18 in Norway (NIF's guidelines
   page, the stricter of its figures). For the public pages:

   | Age | Whose yes |
   |---|---|
   | below the consent age (13) | a full guardian |
   | from it to `publicationAge` | the person **and** a full guardian |
   | from `publicationAge` | the person; until the adult age a full guardian may withdraw |

   Any one of them withdraws alone, at once. After a guardian has withdrawn,
   only that guardian can say yes again (as with the protected flag,
   ADR 0022), so that one parent cannot overrule the other. Existing photo
   consents given by a 13 to 15-year-old alone stay valid for what they were
   given for, but count here only once a guardian has confirmed. The purposes
   are asked for only after the board's recorded decision (ADR 0041), which
   the page's settings offer in the same flow.

6. **Contacts follow roles.** A contact is a role ("Ordförande", a team's
   leaders) or a function ("Kansliet") with a function address. Who holds a
   role is looked up when the page is read. Their name, and their telephone if
   they chose it, needs `contact_publication`; without it the role stands with
   the function address. A login email is never shown.

7. **What we never show of children** (below the adult age), whatever anyone
   has consented to:
   - the family name: the first name only; two with the same first name get
     no initial, the jersey number tells them apart;
   - a portrait beside a name. Profile pictures of children are never public,
     and a picture in a post names nobody in it;
   - statistics, playing time, attendance, birth years or ages per person;
   - **names together with where and when they will be.** For a children's
     group they are alternatives. A team that shows names (its squad, or
     children mentioned in posts) shows of what is coming only the opponent
     and the date; a team that shows times and places names no child
     anywhere, and its squad cannot be turned on. The API refuses the
     combination (`public_names_or_times`).
   - what happens right now: a children's match appears once it is over.

   A group is a children's group when one of its members is below the adult
   age or its birth years reach below it.

## Posts

8. **One kind of thing to write.** `public_posts` has the kinds
   `match_report`, `blog` and `news`, a title, a text in the shared Markdown
   subset, at most ten pictures (_chosen here_), a group or none, and for a
   match report its activity. An announcement is still never public
   (ADR 0053): "Visa också på webbplatsen" copies it to a `news` post, which
   then lives its own life.

9. **Mention people, do not type them.** The writer picks people with `@`.
   The text stores a reference, and the public presenter writes the name, or
   "en spelare" when the person may not be shown, also later when a consent
   ends. Names typed by hand are looked for when the post is checked: if the
   text holds the name of a member who may not be shown, the post waits for
   review. The writer is told only that it needs a look, not whom it is
   about, since that would point out a protected person.

10. **Who publishes at once, and who needs approval.**

    | Writer | Result |
    |---|---|
    | holds `club.public_posts.publish`, or `group.public_posts.publish` in the team | published at once when the check passes |
    | keeps the score or is a member of a team that lets its members write | waits for one of the above |
    | **below the adult age** | **always waits for an adult who holds a publish permission**, whatever roles they have |
    | anyone, where the club chose "föreningen godkänner allt" | waits for the club's |

    Below the country's own-account age one does not write. Nobody approves
    their own waiting post. A minor's name stands with the post only with
    `name_publication`; otherwise "En spelare i P2012". Up to
    `publicationAge` the guardians get a notice with a link when it is
    published. A change to a published post goes through the same check, and
    the version already shown stays until the new one passes.

11. **Publishing is a pipeline in the worker, with a named reason for every
    stop.** `submitted` → check (pictures ready, people allowed, names in the
    text, the match over) → `published`, or `waiting` with a code. The text
    and each picture are judged separately: a picture that may not be shown
    is held back and the report is published without it. The club gets its
    report within a minute, and nothing waits silently: writer and approvers
    get a notice.

12. **From the match in the app.** The match report is a tool of the match
    frame (`report` in `MATCH_TOOLS`; like notes a row of its own, with no
    events and no keeper). Two or three sentences and one picture are enough;
    title, date, opponent and score fill themselves in. It is written to
    the phone's encrypted store and sent through the outbox, with IDs made on
    the phone, so it works without a network and sending twice publishes
    once. **The rules are applied when it arrives, not when it was written:**
    a consent withdrawn while the phone was offline counts.

## Pictures

13. **Processed once, served by us.** The phone sends a new JPEG of at most
    2048 px. The worker checks, scans and re-encodes with the profile
    pictures' code (ADR 0061), which leaves EXIF, location and comments
    behind, writes WebP at 480, 960 and 1600 px, and deletes the upload. Each
    picture needs an alternative text; the form suggests one without names.

14. **Who is in it.** The writer answers one question before a picture can
    be sent: "Vem går att känna igen?" with **Ingen**, **Personer i laget**
    (picked from the squad; "Alla som var med" is one tap) or **Även andra**
    (opponents, spectators).
    - Everybody picked needs `photo_publication`, complete for their age.
      One who lacks it holds the picture back.
    - _Även andra_ always waits for someone who may publish, and who confirms
      that those recognised have agreed or are not recognisable.
    - A leader who may read consents sees the crossed-out camera while
      choosing, as today. Others learn only that the picture waits.
    - **"Dölj ett ansikte":** rectangles the writer draws are made unreadable
      in the pixels by the worker, and the unmasked version is deleted. It is
      often the way to use the picture at all.

    We do not recognise faces, not even to count them (_chosen here_): it
    would mean biometric processing of children to protect their privacy.
    For Norwegian clubs pictures with children picked in them are not
    published until a consent per picture exists (_chosen here_, NIF's rule).

15. **Pictures are not pre-signed links.** A pre-signed link works until it
    expires. Public pictures are read from the web's own address
    (`/c/<slug>/media/<id>/<size>.webp`), which asks each time whether the
    picture may still be shown, and carry `Cache-Control: no-cache` with an
    `ETag`: a browser or a CDN keeps the bytes but must ask first.

## Taking away

16. **At once means at the next request.** Withdrawing a consent, setting the
    protected flag, leaving the team or the club, hiding a post or turning
    the page off drops the club's cached public data in the commit hook that
    already clears the authorization caches; a cached answer lives at most
    60 seconds if that fails. Names and pictures are judged when they are
    read, so nothing has to be found and rewritten. A picture someone in it
    has removed, or that a leader deletes, loses its files at once. One that is
    only held back (a consent ended, a player left) is kept for its publishers
    for 30 days, so that they can hide a face, and is then deleted. Taking
    away works in a read-only club and after the feature has ended.

17. **Reports.** Every post and picture has "Anmäl". The report needs no
    login. A picture reported is hidden at once and its publishers decide; a
    person in it, or their guardian, logged in, removes it for good, without
    giving a reason. Against abuse: the rate limits and proof of work of
    ADR 0018's sign-up, at most five hidden this way per club and day (the
    rest are queued), and a picture a leader has reviewed and restored is
    not hidden again by an anonymous report (_chosen here_).

18. **Children's names and pictures age.** Names and pictures of children in
    posts are taken away after 12 months (`public_children_months`, 1 to 36,
    _chosen here_). The post stays, with "en spelare".

19. **What we cannot take back:** search engines' copies, archives,
    screenshots and what others have shared. The consent texts say so in
    plain words before anyone says yes.

## The pages

20. **Automatic first.** Three themes (`clear`, `bold`, `classic`) with one
    set of templates. The club gives a logo and one or two colours; text and
    button colours are computed, and a colour that would give less than 4.5:1
    contrast (3:1 for large text and controls) is darkened or lightened, with
    the result shown. A club cannot choose an unreadable page, nor write HTML,
    CSS or scripts. The home page is a list of blocks in a default order; the
    club moves or hides them, and an empty block is not shown.

21. **Addresses.** `/c/<slug>` and under it `teams/<team>`,
    `teams/<team>/squad`, `news/<post>`, `events`, `documents`, `contact` and
    `privacy`: the same in every language. The language is the club's, with
    `?lang=` for another. Pages use relative addresses only, so that P3.11b
    can serve them elsewhere.

22. **Search engines** may index the club's own pages if the club wants
    (default yes, _chosen here_). **Never indexed**, whatever the club
    chooses: a children's group's squad, any post of a children's group or
    with a child in it, by name or in a picture, and every picture
    (`X-Robots-Tag: noindex, noimageindex, noarchive`, not in the sitemap).
    `robots.txt` must not block them, since a crawler that may not fetch a
    page never sees that it must not index it. Known collectors of training
    data are refused in `robots.txt`; that is a request, not a protection.
    Link previews of never-indexed pages have the club's name and logo, with
    no picture, name or text from the post.

23. **No cookies, no tracking.** The public pages set and read no cookie, do
    not know whether the visitor is logged in, load nothing from other
    addresses and count nobody. Links to join a queue or sign up for an event
    lead to the ordinary app and its login; there are no anonymous forms
    other than the report.

24. **Data is cached, pages are not.** Every page has a CSP nonce, so its HTML
    cannot be shared. The API's answer per club and page is cached in Valkey;
    HTML is rendered from it. No visit in the steady state reaches the
    database.

25. **Permissions, not roles.** `club.public_pages.manage` (settings, theme,
    contacts), `club.public_posts.publish`, `group.public_page.manage`,
    `group.public_posts.publish` and `group.public_posts.write`. Templates:
    the prompt. The feature is `public_pages`, on with billing off and
    in every plan on the hosted service (_chosen here_).

26. **Legal basis.** Names and pictures of picked people: consent. Results,
    teams and the club's own information: the club's legitimate interest,
    without people. The club is the controller; Laganda never relies on the
    constitutional protection for the press (YGL).

**Risks that remain.** Showing a children's squad in public is a real
exposure that the safeguards reduce and do not remove:

- _Someone looks for a child._ A first name, a team, a club and a town may
  be enough for a person who already knows the child. No family name, birth
  year, portrait or coming time and place is given, but the training times
  can be learnt elsewhere. A child who is in danger needs the protected flag,
  and the consent screen says so.
- _A child without the flag whose family is at risk._ We cannot know. The
  question is therefore asked of each family, with no as the default and no
  trace of who said no.
- _Pressure to say yes._ "Everyone else is there." The count is shown to
  leaders without a prompt to chase the rest; the club may not make consent a
  condition, and the text says that nothing changes for who says no. The
  page itself makes a missing child invisible, but classmates notice.
- _A wrong answer about who is in a picture._ A person answers, and can be
  careless. Reports, one-tap removal and the notice to those picked are what
  catches it.
- _Copies_ (decision 19), and pictures of children taken from the page and
  altered. Smaller sizes would not prevent it. Whoever wants none of this
  chooses `adults`.

The recommendation to clubs, in the setting's own text: begin with `adults`,
and let children's teams show results and reports without squads.

**Consequences.**

- Consents get a second yes (`guardian_confirmed_*`), used here only.
- When someone leaves the club, their consents end (ADR 0041) and pictures
  they are picked in disappear, team pictures too. A leader can hide the face
  and publish the picture again within the 30 days of decision 16.
- Pictures cost a request to our server each time they are shown, answered
  from the cache.
- The privacy impact of a feature aimed at the public and about children
  needs an assessment (DPIA) before the hosted service turns it on:
  `docs/dpia-public-pages.md`, written in part A.

## As implemented

**Part A (2026-12-24, migrations 0103 and 0104).**

- _The boundary is in the database._ A visitor's request runs without a
  tenant; `app.public_*` are `SECURITY DEFINER` functions that take a club,
  set it for themselves and give ready-made answers, or nothing when the page
  is off. `app.public_scope`, which sets the club, is granted to nobody.
  `app.publishable_people(club, purpose, people)` is decision 4. The preview
  calls the same functions as somebody who manages the page.
- _Names or times_ is a stored choice per group, `shows`. Changing it turns
  off what no longer goes with it, and nothing comes back by itself.
- _The second yes:_ `consents.guardian_confirmed_*`, given with
  `POST /people/{id}/consents/{purpose}/confirm`. A guardian's withdrawal is
  remembered on the consent; another guardian and a paper form are refused
  until that guardian says yes again, or is no longer a full guardian, or the
  person is an adult. The young person's own yes is kept but shows nothing
  meanwhile.
- _Results_ need a score of their own: `match_records.result`, written when a
  match is ended. Matches ended before the migration are not shown.
- _What bumps the cache at once:_ consents, protection, memberships, roles,
  guardianships, and every setting and mark. A new result, a changed event or
  a renamed group appears within the 60 seconds an answer lives.
- _The web_ marks the request in the proxy, which also takes the cookies
  away, so nothing under `/c/` can read a session. The colours are a small
  stylesheet (`/public-theme/<two colours>.css`) and not a style element, so
  that the settings' preview works under the member pages' CSP. `robots.txt`
  names no site map, since nothing public lists the clubs; each club's is at
  `/c/<slug>/sitemap.xml`.
- _JavaScript:_ the prompt asked for at most 110 KB. The pages have no script
  of ours, but React and Next.js alone are about 130 KB, so the budget is
  138 KB (134.3 KB measured).
- _Defaults that can be changed in one place:_ the registry's defaults and
  the parts shown first (`PUBLIC_ITEMS`), `PUBLIC_CACHE_TTL_SECONDS`,
  `publicationAge` and `childPictures` in the country packs,
  `clubs.public_squads` (`none`), `public_children_months` (12) and
  `public_post_approval`; the last two are used from part B.
- _Not in part A:_ "Anmäl innehåll" in the footer and the check of names in
  free text (part B); the second yes in the app and "Här syns du" (part C).

**Part B (2026-12-25, migrations 0117 and 0118).**

- _Only the worker publishes._ The API stores what was sent in and says
  `public_post.submitted`; `public_posts:check` reads the consents, judges
  the text and every picture, and writes the result in one transaction.
  Running it again changes nothing.
- _Judged when read, not only when published._ `app.public_post_pictures`
  asks at every request for the consent of everybody picked. The bytes are
  behind the same question: `/c/<slug>/media/<id>/<size>` is 404 for a
  picture that is held, hidden, removed or unknown, without a difference.
- _Two codes are never told apart to a writer._ `protected` and
  `consent_missing` both reach the web as "cannot be shown". Somebody
  picked whom the writer may not see (protected since) stays picked when the
  other answers change, so that changing them cannot bring the picture back.
- _Who approves._ Whoever may publish approves by sending in; what a child
  wrote always waits for somebody else, an adult. Approving marks the
  pictures as reviewed, except those with _others_ in them, which are
  confirmed one by one.
- _Nobody approves what they have not read._ A post has a `revision` that the
  database counts up with every change to its text, and each picture one for
  its answers and hidden faces. Whoever approves, sends in somebody else's
  post or shows a held picture sends back the revisions the page had; if one
  differs, or a picture has come since, the answer is `public_post_changed`
  and the page shows the new version. A picture that is still being made has
  no revision and is never counted as looked at. They are counters and not
  checksums, which could be used to guess who is picked.
- _Hidden faces_ can be added, not taken away: the picture is made again
  from the stored one, all three sizes, under a new version, and the
  earlier files are deleted.
- _The writer's name_ is not on the page. A blog post says "En spelare i
  P2012"; naming the writer waits until somebody asks for it. "Här syns du"
  lists one's own posts too, and taking oneself out of one withdraws it.
- _Mentions_ belong to a team's posts. The club's news has none, since the
  list to pick from would be the whole register.
- _Announcements_ (decision 8): "Visa också på webbplatsen" opens a new post
  with the text filled in. Nothing is published by itself.
- _Reports_ hide a picture at once, at most five a day in a club, never one
  that a leader has restored. A report of a post is a question to those who
  publish and hides nothing. The form works without JavaScript; it is the
  one page under `/c/` whose CSP allows a form. There is no proof of work
  (decision 17), which would need a script: the rate limit and the daily
  limit stand in for it.
- _A post that was taken away does not come back._ The retention job deletes
  it after 30 days. An address (`slug`) is made of the date and the team
  for reports and posts by members, of the title only for the club's news.
- _Children's teams' posts_ and posts with a child in them are `noindex`,
  not in the site map, and their link preview has the club's name only.
- _Norway:_ `childPictures: unavailable` in the country pack and
  `app.child_pictures_shown` (a test compares them). A consent per picture
  is a decision still to be made.
- _Not in part B:_ writing from the match in the app, its outbox and "Här
  syns du" in the app (part C).

**Alternatives considered.**

- _A public audience on everything_ (announcements, activities, groups): one
  wrong tap would publish what was meant for the team.
- _Publishing copies at the moment of approval_ (a static site): fast, but a
  withdrawal must find every copy, and a missed one stays.
- _Consent per team or per picture everywhere:_ more precise, but families
  would answer dozens of questions and learn to tap yes. The notice after
  publication with one-tap removal gives the control where it matters.
- _No children's squads at all:_ the safest. The maintainer decided that the
  club chooses; the default is none.
- _A general site builder:_ a different product, and pages nobody updates.
