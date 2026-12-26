# 0085 — Service providers: companies beside the clubs, asked for quotes, never shown a member

**Status:** Accepted (2026-12-25, P3.27; not built). The maintainer accepted
the proposals, points marked _chosen here_ among them. **Open:** the size of
the fee (13), and which company or association sends the invoices; both are
decided with them before part C. Builds on ADR 0022 (protected identity), 0023
(global tables), 0031 and 0045 (entitlements, billing), 0048 (transport), 0058
(sizes), 0077 (public projections), 0079 (hooks) and 0084 (operators).

**Context.** The maintainer wants companies to be able to register in Laganda
and offer services to the clubs, each kind of service as a module, travel first
(bus companies), later clothes and printing. The clubs a company can serve see
it. Laganda takes a small fee to finance the service.

A club that needs a bus today writes the same email to three companies and
compares the answers by hand. The activity already knows the day, the place and
roughly how many are coming. What is new and needs care: somebody outside the
clubs logs in, Laganda earns money on what clubs buy, and part of the law for
platforms may apply.

**Decision.**

## Who a provider is

1. **A provider is not a club.** `providers` is a global table with its own
   people (`provider_people`: a person, a role, from, to) and its own boundary:
   `withProvider(...)` sets `app.provider_id`, and row-level security lets a
   provider's transaction read that provider's rows and nothing of any club's.
   A person logs in with the same account as everywhere; someone who is both a
   coach and a bus driver changes between the two, and neither sees the other.
2. **A provider sees what the club sent, never the club.** Sending a request
   writes a **snapshot** in a closed schema, one row per chosen provider
   (`service_request_recipients`). That row is all a provider can read: no
   query and no policy reaches the club's own tables (as ADR 0078). It holds
   the club's name, municipality, times, places, **numbers** of people and what
   the club writes. Never a list of people, names, ages or needs per person.
3. **One contact person, chosen for the request.** An adult who accepts to be
   it. Their name, and the telephone or address they pick, reaches the provider
   through a presenter of its own (`ProviderContactPresenter`, beside
   `PublicPersonPresenter`), only once the club has accepted a quote, and until
   30 days after the job. Before that, questions go through the request itself.
   A person with protected identity cannot be the contact (ADR 0022).
4. **Approved by an operator before anyone sees it,** per kind of service. The
   operator checks with the public registers and with contact details found
   there, not with those the applicant typed, so that nobody registers in
   another company's name:

   | Check | Where | Again |
   |---|---|---|
   | The company exists, and the applicant acts for it | company register; a call or letter to its registered address | when it changes |
   | Approved for F-tax, registered for VAT | [Skatteverket's service](https://www.skatteverket.se/hamtaforetagsinformation) | every 6 months |
   | Travel: permit for commercial traffic | [Transportstyrelsen's service](https://www.transportstyrelsen.se/sv/vagtrafik/yrkestrafik/bestallaransvar/) (one at a time, free) | every 6 months, and at an order when the check is older than 30 days |
   | Liability insurance | the certificate: insurer, amount, valid until | before it runs out |

   Only the result, the date and who checked is kept, and the insurance
   certificate. A check that has run out hides the provider from new requests
   by itself and tells both sides of coming orders. The club sees what was
   checked and when, with the link to check it again: Laganda's check is a
   help, not a guarantee, and the page says so. A sole trader's company number
   is a personal identity number: encrypted at field level and never shown. New
   operator capability: `providers` (ADR 0084, decision 4).

## A small contract for kinds of service

5. **`SERVICE_KINDS` in `packages/shared`,** as `ACTIVITY_TOOLS`: a kind is
   code in this repository, not a plugin by others. It says
   - its key and words, and the checks it needs (4);
   - three Zod schemas: the provider's **profile**, the **request** and the
     **quote** (kept as `jsonb`, checked at the boundary);
   - how coverage is given (6) and which state means "done";
   - its web and app components, and the source it may be opened from (an
     activity, an event, nothing).

   Everything else is common and built once: providers, approval, coverage,
   sending, quotes, states, messages, cancellation, fee. Two kinds are the
   measure: travel is built, clothes and printing is written down in the prompt
   before part A is finished and must fit without a new common column. We build
   no catalogue, basket, stock, search or payment until a kind needs it. A kind
   gets tables of its own the day `jsonb` is not enough.
6. **Coverage is a list of areas, and distance is never computed.** The
   provider picks whole counties, single municipalities, or the whole country.
   The club picks its municipality once (`clubs.municipality_code`; today there
   is only an address); a request asks with the municipality of its starting
   place, the club's own unless changed. Matching is one indexed look-up of a
   code. No coordinates, no address, no map service. The areas are data in the
   country pack. A radius was rejected (_chosen here_): it needs positions for
   places we do not have and says less than "we drive in Västerbotten".

## From request to done

7. **Request → quotes → accepted → confirmed → done.**
   - The club writes one request and picks at most eight of the providers that
     match. Only those get it. They do not learn who else did, or how many.
   - A provider answers with a quote (price without and with VAT, terms, valid
     until) or "Inte den här gången". It may ask a question first.
   - The club **accepts** one; the others are told that it went to somebody
     else, not to whom and not the price. The provider **confirms** within two
     working days (_chosen here_: the bus may have been taken since). Only then
     is it an order, between the club and the company. The screen says so
     before the tap.
   - The day after, it becomes done by itself unless somebody says otherwise.
     Then the club may answer three yes-or-no questions (on time, as agreed,
     would order again), shown as numbers from the third answer. No free text:
     it would need moderation and would name drivers.
8. **Money and terms are written down once.** The accepted quote with its
   cancellation terms is copied to the order and never changed; a change of
   times or price is a new quote on the same order. The cancellation terms have
   one form for all: free until N days before, then a percentage. If the
   provider cancels, the club's people are told at once and can send the same
   request to the others with one tap.
9. **Connected to the calendar through hooks** (the pattern of ADR 0079). A
   request can start from an activity, an event or a programme, which fills in
   day, places and the number who said yes. When a bus is confirmed, the
   activity becomes "gemensam transport" with the meeting place and time (ADR
   0048); if cars have been offered, the leader is asked first. If the activity
   is moved or cancelled, the leader is reminded about the bus; nothing is
   cancelled by itself. Members see "Buss från Sporthallen 07.15", not the
   company.
10. **Not advertising.** Providers are seen only by adults with a permission to
    ask for services, on a page they open for that purpose. Never on pages for
    members, in notices to them, on public pages or to a child's account. No
    logos in lists, no paid places, no "recommended", no reminders to buy.
11. **The order says nothing about money.** Providers are listed by name,
    beginning at a different letter for each club and day (_chosen here_), and
    quotes in the order they came; the club can sort by price. The page says
    so. The fee is the same for everybody within a kind, and neither it, the
    number of orders nor the answers in 7 move anyone.

## The fee

12. **The provider invoices the club, Laganda invoices the provider.**
    Compared:

    | | (a) Invoice the provider afterwards | (b) Laganda in the payment chain |
    |---|---|---|
    | Whose money passes us | nobody's | the club's |
    | Permit | none that we know of | a payment service, or a licensed company that does it for us |
    | Cost | one invoice a month to each company | a charge on the whole amount, refunds, disputes, accounts for others' money |
    | VAT | on our fee | risk of being seen as the seller of the whole trip, if we sell in our own name and collect the payment |
    | Risk | an unpaid small invoice; someone goes round us | a bankrupt provider with the club's money on the way |
    | Fits | ADR 0045 (invoices) | against ADR 0064: Laganda never holds the clubs' money |

    **Decided: (a).** Going round it is accepted: the fee is to be so low that
    it is not worth the trouble, and we do not police it.
13. **How it is counted, and what is open.** The size is **not decided** (the
    maintainer, 2026-12-25). It is a setting for each kind of service, made by
    an operator, with no value from the start; without it there is no fee, no
    line about one and no invoice. Nothing in the code or the texts names a
    figure. The form we build for is a percentage of the accepted price without
    VAT, with an optional highest amount per order, the same for all within a
    kind, copied to the quote when it is sent. Nothing on a cancelled or
    disputed order, and no fee for being listed or for answering. Collected
    monthly, or quarterly when it is small. Invoices use the service's own
    ledger (ADR 0045), which learns to have a provider as payer the way ADR
    0081 taught the fees module. An unpaid invoice hides the provider from new
    requests; orders made are untouched.
14. **Seen by both, before anyone decides.** The provider sees the fee while
    writing the quote, the club beside the price: "{pris}. Av det betalar
    bolaget {avgift} till Laganda." The club pays nothing extra to Laganda, and
    we do not pretend that the fee is free for it: the page says that the
    company has probably counted it in.
15. **How this fits D.1.** The cost of Laganda is shared by active members.
    Fees from providers are **not** a part of that sharing but an income with a
    line of its own in the open costs: first against what the services
    themselves cost (the checks, the lawyer, support), the rest into the same
    visible buffer, which lowers the clubs' price when it is full. No club gets
    a better price or a better place because it buys through Laganda. The
    tension should be said aloud: whoever earns on purchases gains from more
    purchases. Decisions 10, 11 and the common fee are the guard, and the level
    is decided in the open, once a year.

## Running it

16. **Off unless turned on.** `FEATURE_SERVICES` is false by default (as the
    public pages); with it off the routes answer 404 and nothing else changes.
    The entitlement `services` is in every plan. A self-hosted installation may
    turn it on: its own operators approve its own providers, and with
    `BILLING_ENABLED=false` there is no fee and no invoice. Installations do
    not share providers.
17. **To be checked by a lawyer before the hosted service turns it on.**
    Nothing here is legal advice; what we read and what we could not confirm:
    - _Our role:_ go-between, not seller; whose terms apply; what happens when
      a bus does not come; when an agreement is made (7).
    - _Package travel._ A linked arrangement is at least two kinds of travel
      services for the same trip under separate contracts, and the one that
      facilitates it can need a travel guarantee
      ([Paketreselagen](https://data.riksdagen.se/dokument/sfs-2018-1217.html)).
      Therefore **transport only**: no hotels, no tickets. The law exempts
      trips under 24 hours without a night, and those arranged without profit,
      occasionally, for a limited group; whether a club's cup trip is one is
      the club's question, and we should not answer it.
    - _Who must check the permit._ The buyer can be liable for ordering from a
      company without one; the government bill speaks of professional buyers
      ([prop. 2017/18:209](https://data.riksdagen.se/dokument/H503209)).
      Whether a club, or we, count is not settled in what we found.
    - _Rules between platforms and businesses_ ([EU
      2019/1150](https://eur-lex.europa.eu/eli/reg/2019/1150/oj/eng)): written
      for platforms that connect businesses with **consumers**; a club may not
      be one. The Commission proposed to repeal it in November 2025, and we
      found no final decision. We follow its idea anyway: clear terms, notice
      of changes, reasons when somebody is removed, and how the order is made
      (11).
    - _Digital Services Act_ ([EU
      2022/2065](https://eur-lex.europa.eu/eli/reg/2022/2065/oj/eng)): the
      trader information in article 30 concerns platforms for consumers, and
      [article
      29](https://www.springlex.eu/en/packages/dsa/dsa-regulation/article-29/)
      exempts micro and small companies. Approval (4) collects much of the
      same. What applies to every host (notice, reasons) is the pattern of ADR 0078.
    - _Reporting to the tax agency (DAC7):_ Swedish platforms report [sellers
      and what they were paid](https://skatteverket.se/plattformsekonomi).
      Whether we must, when no payment passes us, or can be exempt is **open**.
      Orders keep what such a report would need.
    - _VAT on the fee,_ and foreign providers: to begin with only companies in
      the seller's country, as ADR 0045.
    - _Public procurement_ is not for ordinary clubs, we believe, but the test
      is about funding and control and not about the form
      ([Konkurrensverket](https://www.konkurrensverket.se/globalassets/dokument/informationsmaterial/rapporter-och-broschyrer/informationsmaterial/upphandlingsreglerna-en-introduktion.pdf)).
      A club that is mostly municipal must ask. We build nothing for tenders.

**The manifesto's four questions.** _Easier to understand, and the club
decides?_ Yes: quotes side by side, and nothing is bought without a person with
the right to. _Everyone?_ A request is a form with most of it filled in. _As
well protected?_ Yes, if 2 and 3 hold: numbers, not people. _Cheap?_ The
machine costs nothing worth counting; the checks cost somebody's time.

**Consequences.**
- A second kind of tenant. Every test that walks the club boundary gets a twin
  for providers: company A, company B, a club, a member, an operator.
- The hosted operator is the controller for the providers' people, which is new
  and goes into `docs/gdpr.md` and the terms. The provider is responsible by
  itself for the contact details it gets.
- Someone has to answer when a bus does not come. A line about what Laganda
  does and does not do then stands on the order.

**Running cost.** Some rows and a handful of emails per request: nothing worth
counting. The real costs are people's: the approvals and re-checks (by hand
until they are many; the industry's service for checking many permits, BKY, has
a fee we have not looked up), one opinion by a lawyer (ask for a price first),
and support. Their hours are logged during the pilot, and the fee is set from
them.

**Alternatives.**
- *A provider as a club of its own type:* gets login and invoices for free, but
  also members, groups, guardians and every policy written for them; one
  mistake would let a company into the clubs' world.
- *A page of addresses to companies:* nearly free, and no law to read. Nobody
  compares, nothing reaches the calendar, and it ages. It is what remains if
  the lawyer's answer is too expensive.
- *A fixed yearly fee per provider:* simpler to invoice and no gain from sales,
  but it keeps small companies out before they have had an order.
- *A general marketplace engine:* built for needs nobody has yet.
