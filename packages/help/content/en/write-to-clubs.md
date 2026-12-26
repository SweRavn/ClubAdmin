---
id: write-to-clubs
title: How to write to the clubs
summary: Security messages, downtime and news, who gets them, and how to see which clubs have confirmed.
guides: operator 25
screens: /ops/messages, /ops/messages/new, /ops/messages/[messageId]
keywords: message, incident, security, confirm, contact list, news
related: operator-console, keep-it-running
updated: 2026-12-26
---

You need “Messages” for this. First choose what it is about:

- **Security** goes to everyone who manages the clubs, also those who have turned notices off. They are asked to confirm that they have read it.
- **Operations** is for planned downtime and the like.
- **News** can be turned off by each person. Only news can go to all members.

## Write and send {#send}

1. Open “Messages to the clubs” and choose “Write a message”. Has something happened? Start from the template for a security incident.
2. Write in the languages the recipients have. Choose “Save the draft”. Nothing is sent yet.
3. Should only some clubs get it? Search for them and add them.
4. Under “Who gets it” you see how many it goes to, and whether a text is missing in a language.
5. Read the preview. Write why you are sending it and press the button.

A message to all members must be about something that concerns them. If there is another operator with “Messages”, they must approve it first.

> What has been sent cannot be taken back or changed. Did something go wrong? Write a new message.

## Who has confirmed? {#confirmed}

Open the message. You see how many have read it and which clubs have not confirmed. You never see the managers’ names. It is enough that one manager of each club confirms.

After 24 hours the managers of clubs that have not confirmed get a reminder. You call the clubs that are still missing.

## The phone numbers {#contacts}

The managers’ names, email addresses and phone numbers are written every night to an encrypted list outside the server. It opens only with the operators’ own key, on a computer that has the key. So the numbers are there also when everything is down, but never in the console.

Someone with a protected identity is on the list without details. Reach them through somebody else in the club.

At the bottom of the page “Messages to the clubs” you see when the list was last written. If it says that the list is not written, the server has no encrypted copy of the backups with the operators’ key.
