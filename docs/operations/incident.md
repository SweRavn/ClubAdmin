# Security incidents

What to do when something is wrong, for whoever runs a Laganda server.
**Print this page or keep it in your password manager**: it is needed when
the server is not. The technical steps after a break-in are in
[runbook 4](../../infra/backup/runbooks/04-breach.md).

## Before anything happens

Fill in and keep outside the server:

| Role | Who | Phone |
|---|---|---|
| Leads the work and decides | | |
| Does the technical work | | |
| Informs clubs and answers questions | | |
| Stands in for each of them | | |
| Hosting, DNS and email provider: support and customer number | | |

- Requests by email or message to change a bank account, a phone number or
  an administrator are **confirmed by calling a number you already have**. A
  voice or a video can be faked.
- Practise once a year, the first time before the first real members: choose a
  case below, go through it aloud, restore a backup for real, write down what
  was missing.

## Whom to contact

| Whom | When | How |
|---|---|---|
| The police | A crime: intrusion, extortion, fraud | 114 14; 112 if it is happening and someone is in danger |
| CERT-SE | Help and advice; tell them about attacks | cert@cert.se, 010-240 40 40 |
| IMY | Personal data lost, changed or seen by the wrong person, unless a risk to people is unlikely: **within 72 hours** of finding out | the form on imy.se |
| The clubs | As soon as their data is affected: they are responsible for it and make the report to IMY; you help them | [as below](#telling-the-clubs) |

Whether the Swedish cybersecurity act (2025:1506) applies, with its own
deadlines for reporting, depends on who runs the service. Find out before
the first club joins.

## The first hour

1. **Write down** the time, what you saw, and everything you do from now on.
2. **Do not turn the server off or delete anything.** Take a snapshot at the
   provider: evidence is lost when a server restarts.
3. **Stop it spreading**, the smallest step that does:
   - one account: end its sessions and lock it in Zitadel's console;
   - the whole server: let only your own address through the provider's
     firewall. The snapshot, the vault and the audit stream stay.
4. **Decide what it is** and follow the case below.
5. **[Tell the clubs](#telling-the-clubs)** what you know, what you do not know
   and when they hear from you next.

## Telling the clubs

**The service works and you trust it:** `/ops/messages`, "Start from the
template for a security incident" ("Börja från mallen för en
säkerhetsincident"). Fill in the brackets in each language, read the preview
and send it as *Security*. It reaches everyone who administers a club by
email, notice and push, whatever they have turned off. The page shows which
clubs have not confirmed; they are reminded after 24 hours. Call those that
matter most without waiting for that.

**The service is down, or somebody may still be in it:** use another channel.
The names, email addresses and phone numbers of the clubs' managers are in the
[vault](../../infra/backup/README.md#the-contact-list), written last night. On
your own computer, with the vault reader's key in the environment:

```sh
pnpm ops:contact-list --identity laganda-vault-1.txt          # shows it, in no file
pnpm ops:contact-list --identity laganda-vault-1.txt --run 20261223T034000Z
```

Write to them from an ordinary mailbox, everyone as a blind copy, and call.
Somebody with a protected identity is on the list without details: reach them
through another manager of the club.

**Without a vault there is no such list.** Then keep the phone number of each
club's contact in the password manager, by hand. `/ops/messages` says whether
the list is written, and when.

## Cases

**`LagandaRowSecurityViolation`.** The database stopped a write into another
club, so nothing was changed. The API's log has the request ID; the audit log
says who. Usually a bug: fix it the same day. If someone tried on purpose,
continue as for a break-in.

**`LagandaOperatorsChanged`.** `/ops/operators/log` says who appointed or
ended whom, and why. If nobody on the team did it: a break-in. End the
operator's task at `/ops/operators`, or on the server
([production.md](production.md#without-the-console)).

**`LagandaManyExports`.** Look in the audit log for who exported what. Call
the person. If it was not them, end their sessions (`/ops/sessions`, or lock
the user in Zitadel), lock the account and treat the data as taken.

**`LagandaManyRefusals`.** One address: add it under *Suspicious networks*
(`/ops/suspicious-networks`) or block it in the provider's firewall. Many
addresses: an overload attack.

**`LagandaManyFailedLogins`, `LagandaAccountsLocked`.** Someone guesses
passwords or tries stolen lists. Zitadel locks an account after ten wrong
passwords. Its event log has the addresses the logins came from; block the
ones that stand out in the provider's firewall:

```sql
-- in the database "zitadel", as its superuser
SELECT payload->'user_agent'->>'ip' AS address, count(*)
FROM eventstore.events2
WHERE event_type = 'session.added' AND created_at > now() - interval '1 hour'
GROUP BY 1 ORDER BY 2 DESC LIMIT 20;
```

Call the people whose accounts were locked, and unlock them in Zitadel's
console.

**`LagandaSecondFactorRemoved`.** The API's log line "second factor removed"
has the Zitadel user's ID (`accounts.idp_subject`; `elevated: unknown` is one
of Zitadel's own administrators). Call the person. If it was not them, end
their sessions, lock the account and continue as for a break-in.

**`LagandaLogsNotShipped`.** `docker compose logs log-shipper` names the
reason, most often the key or the bucket. If someone stopped it: a break-in.

**A break-in.** [Runbook 4](../../infra/backup/runbooks/04-breach.md):
evidence, a clean server, new secrets, a restore from before the intrusion.

**Ransom.** The same as a break-in. **Do not pay**: it gives no guarantee and
pays for the next attack. Restore from the locked backups or from the
[vault](../../infra/backup/runbooks/05-vault.md).

**An overload attack.** Check with the outside monitor that it is not a fault
of your own. Ask the provider what it filters. Block the worst addresses in its
firewall, not on the server. If the disk fills with logs, fix that first.
An overload can hide a break-in: look at the audit log too.

**After a serious vulnerability.** Update first
([production.md](production.md#updating-fetch-back-up-migrate-switch)). Then
ask whether it was used before that: look from the day it became known for new
operators and administrators, exports, unknown logins on the server
(`last`, `journalctl -u ssh`) and containers you did not start (`docker ps`).

**A wrong account number, or money sent to the wrong place.** Call the bank at
once: a payment can sometimes be stopped the same day. Then the police.

## Afterwards

Within two weeks: what happened, how it was found, what worked, what did
not, and what changes. An issue for each change (label `security`; use a
private security advisory while the flaw is open). Send the clubs a summary.

## Template: to the clubs

The console has the same text in Swedish, English and Norwegian.

> **Subject: Security incident in {product}, {date}**
>
> On {date and time} we found that {what happened, in one sentence}.
>
> **What it means for your club:** {which data, how many people, what we do not
> know yet}.
>
> **What we have done:** {steps}.
>
> **What you need to do:** You are responsible for your members' personal data
> and may have to report this to IMY within 72 hours, counted from when you
> got this message. We help you with the facts. {Change passwords, inform
> members, …}
>
> We write again {date and time}. Questions: {name, phone}.
