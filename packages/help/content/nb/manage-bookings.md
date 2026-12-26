---
id: manage-bookings
title: Slik styrer du klubbens lokalbookinger
summary: Gjør et sted mulig å booke, svar på forespørsler og sperr tider.
guides: administrator 50
permissions: club.bookings.decide, club.facilities.manage
screens: /clubs/[clubId]/facilities/requests, /clubs/[clubId]/facilities/[locationId]/settings, /booking-requests/[requestId]
keywords: hall, bane, vaktmester, godkjenne, avslå, sperre, åpningstider, utleie
related: book-facility
updated: 2026-12-26
---

Klubben velger selv hvilke steder som skal kunne bookes. Alle andre steder fungerer som før.

## Gjør et sted mulig å booke {#setup}

Du trenger tillatelsen «Håndtere bookbare lokaler».

1. Åpne «Administrasjon» og deretter «Steder». Velg «Booking av stedet» ved stedet.
2. Skal stedet kunne deles? Skriv «Antall deler» og velg «Endre antallet». Tell de minste bitene som noen kan booke.
3. Gi hver flate et navn, og kryss av for hvilke deler den består av. Under «Slik kolliderer flatene» ser du hva som ikke kan bookes samtidig.
4. Fyll ut «Åpningstider» og «Dager som avviker».
5. Gå gjennom «Regler» og velg «Lagre».

Står det «Ingenting er lagret ennå»? Da påvirker endringen noe som allerede er planlagt eller booket. Les hva det er, og velg «Lagre likevel» hvis det er slik du vil ha det.

Fjerner du krysset ved «Stedet kan bookes», kommer det ingen nye forespørsler. Det som allerede er booket, gjelder fortsatt.

## Hvem kan booke direkte? {#direct}

Til å begynne med svarer noen på hver forespørsel. Kryss av for «Foreningens grupper booker direkte når flaten er ledig» og dagene det gjelder, så slipper dere å svare på dem. Uten noen dag bookes ingenting direkte.

Vil dere leie ut til medlemmer? Kryss av for «Voksne medlemmer kan be om å leie for egen del». De forespørslene venter alltid på svar. Priser og fakturaer finnes ikke her ennå, så avtal betalingen på en annen måte.

## Svar på en forespørsel {#requests}

Du trenger tillatelsen «Avgjøre bookinger». Du får en melding når noen ber om en tid.

1. Åpne «Kalender», fanen «Lokaler» og deretter «Forespørsler».
2. Åpne forespørselen. Ved hver tid står det om noe er i veien.
3. Velg «Godkjenn» eller «Godkjenn alle tider». Er noen tider opptatt, kan du godkjenne bare de ledige. Da får resten nei.
4. Vil du si nei? Skriv hvorfor, og velg «Avslå».

Den som ba om tiden, får svaret ditt.

> Den samme flaten kan aldri bookes av to samtidig, ikke engang av deg. Avbestill den ene tiden, eller be noen velge en annen flate.

Svar før tiden begynner. Ellers går forespørselen ut.

## Sperr en tid {#block}

Skal det vaskes? Fyll ut tiden under «Book en tid», velg «Ingen: sperr tiden» og deretter «Sperr tiden».

## Aktiviteter uten booket tid {#unbooked}

En aktivitet booker ikke stedet sitt av seg selv. Under «Aktiviteter uten booking», nedenfor kalenderen, ser du det som er planlagt på stedet, men ikke booket. Be gruppen booke, så ingen andre tar tiden.
