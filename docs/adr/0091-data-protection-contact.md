# 0091 — The club's data protection contact

**Status:** Accepted (the maintainer's decisions of 2026-12-26; P3.31, part A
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

**Added when part A was built.**

7. **Who gets a case is one rule in the database,** asked by the list, the
   access and the reminders. Never the asker, whom the case is about, or their
   guardians. A case goes to the managers when the asker says it is about the
   contact, and by itself when the contact or their child asks or is asked
   about. The contact finds no trace of it: not in the list, in a count or in
   the audit log. Without another manager the chair gets it; a question that
   would reach nobody is refused.
8. **Every case is opened before it is read,** not only a protected person's,
   so that the log says who has read it. Only a protected person is told.
9. **A child with a login of their own asks alone.** The guardians see neither
   the question nor that there is one. A guardian who loses the right loses the
   case too, and the contact is told not to answer about the child.
10. **An outsider gets no automatic email.** Anybody can write any address in
    the form, so only an answer from the club is sent. The API seals the
    address and the text for the worker, which does not have the field keys.
11. **Answered cases close after 90 quiet days,** so that the 24 months begin.
    Extending the time (article 12.3) is not built: the contact answers with
    why it takes longer.

**Consequences.** A new kind of personal data, the cases, with a retention of
its own. The operator of the hosted service needs the same for itself; whether
it must have an officer by law is a question for a lawyer.

**Alternatives considered.** *Only officers:* burdens small clubs with duties
the law does not give them. *A contact who must approve:* makes a volunteer
responsible for the board's decisions, and Laganda does not decide how a club
is run.
