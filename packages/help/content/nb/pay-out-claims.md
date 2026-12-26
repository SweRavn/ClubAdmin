---
id: pay-out-claims
title: Slik attesterer og betaler du ut utlegg
summary: Godkjenn medlemmenes utlegg, betal dem samlet gjennom banken og marker dem som betalt.
guides: treasurer 40, leader 75
permissions: club.expenses.pay, club.expenses.attest, group.expenses.attest
screens: /clubs/[clubId]/payouts, /clubs/[clubId]/payouts/new, /clubs/[clubId]/payouts/[batchId], /clubs/[clubId]/payouts/[batchId]/payments, /clubs/[clubId]/expenses
keywords: utbetaling, betalingsfil, pain.001, bankfil, attestering, nettbank
related: claim-expense
updated: 2026-12-26
---

Et utlegg går gjennom to par hender: én attesterer det, og noen betaler det ut. Ingen kan gjøre noe av det med sitt eget utlegg.

## Attester {#attest}

1. Åpne «Utlegg». Det som venter, står under «Utlegg til attestering».
2. Kontroller linjene og åpne kvitteringen.
3. Har laget en lagkasse, kan du velge «Belast lagkassen». Da bærer laget kostnaden når utlegget betales ut.
4. Velg «Attester», eller avslå med en grunn som medlemmet får se.

### Kostnadssted og prosjekt {#booking}

Fører klubben regnskapet i {product}, bokføres utlegget på gruppens kostnadssted, og på prosjektet hvis medlemmet valgte et. Stemmer det ikke, velger du «Endre kostnadssted og prosjekt» ved utlegget før du attesterer. Når utlegget er bokført, kan det ikke endres. Da flytter du kostnaden med et bilag.

## Lag en utbetaling {#new}

1. Åpne «Utlegg», velg fanen «Utbetalinger» og så «Ny utbetaling».
2. Velg hvordan det skal betales, og hvilken dag. Velg «Vis» hvis du har endret noe.
3. Gå gjennom listen. Alle utlegg for samme person blir én betaling. Fjern haken for det som skal vente.
4. Velg «Opprett utbetalingen». Ingen penger er sendt ennå.

Les det som står i gult. Har noen byttet konto etter attesteringen, spør personen på en annen måte enn e-post om det stemmer.

## Betal med en betalingsfil {#file}

Velg «Last ned betalingsfilen», les den inn i nettbanken og godkjenn betalingen der. Du trenger totrinnsbekreftelse og må kanskje logge inn igjen.

> **Prøv en liten fil først.** Filen følger bankenes format pain.001, men den er ikke prøvd mot hver bank. Lag den første gangen en utbetaling med ett enkelt lite utlegg, og se at banken tar imot den.

Filen inneholder fullstendige kontonumre. Slett den fra datamaskinen når banken har fått den. Tar banken ikke imot filen, kan du avbryte utbetalingen eller betale etter listen.

## Betal manuelt {#by-hand}

Velg «Vis listen å betale etter». Der står konto, beløp og melding for hver person. Hver visning logges.

## Marker som betalt {#paid}

Når banken har betalt, velger du dagen og «Marker som betalt». Da ser medlemmene at pengene er utbetalt. Har klubben regnskapet sitt i {product}, bokføres utbetalingen samtidig.

Gikk pengene på en annen måte, for eksempel kontant? Åpne «Allerede betalt på en annen måte» ved utlegget.
