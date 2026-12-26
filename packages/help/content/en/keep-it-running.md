---
id: keep-it-running
title: How to keep the service running
summary: Failed jobs, backups, automations that misbehave, and a database that gets slow.
guides: operator 30
screens: /ops/jobs, /ops/applets, /ops/backups, /ops/database, /ops/hosting
keywords: jobs, errors, backup, database, automation, slow
related: operator-console
updated: 2026-12-26
---

You need “Maintenance” for this.

## Jobs that have failed {#jobs}

Emails, reminders and cleaning are done by jobs in the background. Each job tries several times. Under “Failed” are those that have given up, grouped by cause.

1. Fix the cause first. If it says “a service could not be reached”, for example, that service must be started.
2. Choose “Run again”.
3. Is the job no longer needed? Choose “Drop”. It is then never done.

Emails and push notifications that were not sent in the last week are on the same page. “Send again” sends them once more.

Under “Scheduled jobs” you see when each job ran. If many lines say “Has not run on time”, the background jobs have probably stopped.

## Automations that misbehave {#automations}

Under “The clubs’ automations” you see how often each automation fails. Choose “Pause for everyone” if one causes trouble. The clubs see that it is paused.

When the fault is fixed, choose “Allow again”. Each club then turns its own on.

## Backups {#backups}

Under “Backups” you see when each part was last copied and when a copy was last restored as a trial. Making a copy or restoring one is done on the server.

> A copy nobody has tried to restore is a copy nobody knows anything about. Do a trial restore if the page says it was long ago.

## The database {#database}

Under “Database” you see what takes the most time. The statements are shown without values, so there are no personal details here. Most of it is for those who develop {product}. Pass it on when a statement has become much slower.

If the disk is filling up, the server needs more space.

## Who runs the service {#hosting}

At the bottom of every page it can say who runs {product} here: a name, a link, a short text and a logo. Change it under “Who runs the service”. If you leave the fields empty, nothing shows.
