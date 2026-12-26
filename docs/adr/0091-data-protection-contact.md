# 0091 — The club's data protection contact

**Status:** Accepted (the maintainer's decisions of 2026-12-26; P3.31, not
built). Builds on ADR 0022 (protected identity), 0046 (club-defined roles) and
0084 (the operator console). ADR 0090 (live video) depends on it.

**Context.** The club is the controller of its members' data. Laganda has the
tools (download, erasure, consents, retention, logs) but only an email address
for questions: nobody is given the task, nothing has a deadline, and nobody is
heard before a sensitive function is turned on. Most sports clubs need no data
protection officer by law, but a club that appoints one anyway must follow the
rules for officers.

**Decision.**

1. **A data protection contact is the default, an officer a choice.** The role
   template is "Dataskyddskontakt". "Utsett dataskyddsombud" is a choice on it
   that explains what follows: independent, no instructions, notified to the
   authority.
2. **The contact advises, the club decides.** If the club goes against the
   advice, or turns a sensitive function on without an assessment, that is
   written down with the reason. Nothing is locked.
3. **They see cases, settings and logs,** not members' details in general. A
   case gives access to what it concerns, and that is logged. Never health
   notes, the chat or protected people's data.
4. **A warning, not a ban,** when the chair, the treasurer or a manager is
   chosen as officer, since officers may not review their own decisions.
5. **Nobody appointed:** the club managers get the cases, and the guide for new
   clubs suggests choosing somebody. A case about the contact goes to the
   managers too.
6. **One person may have the role in several clubs,** separately in each.

**Consequences.** A new kind of personal data, the cases, with a retention of
its own. The operator of the hosted service needs the same for itself; whether
it must have an officer by law is a question for a lawyer.

**Alternatives considered.** *Only officers:* burdens small clubs with duties
the law does not give them. *A contact who must approve:* makes a volunteer
responsible for the board's decisions, and Laganda does not decide how a club
is run.
