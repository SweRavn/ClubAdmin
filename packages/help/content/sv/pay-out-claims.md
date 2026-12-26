---
id: pay-out-claims
title: Så attesterar och betalar du ut utlägg
summary: Godkänn medlemmarnas utlägg, betala dem samlat genom banken och markera dem som betalda.
guides: treasurer 40, leader 75
permissions: club.expenses.pay, club.expenses.attest, group.expenses.attest
screens: /clubs/[clubId]/payouts, /clubs/[clubId]/payouts/new, /clubs/[clubId]/payouts/[batchId], /clubs/[clubId]/payouts/[batchId]/payments, /clubs/[clubId]/expenses
keywords: utbetalning, betalfil, pain.001, bankfil, attest, internetbank
related: claim-expense
updated: 2026-12-26
---

Ett utlägg går genom två par händer: en attesterar det, och någon betalar ut det. Ingen kan göra något av det med sitt eget utlägg.

## Attestera {#attest}

1. Öppna ”Utlägg”. Det som väntar står under ”Utlägg att attestera”.
2. Kontrollera raderna och öppna kvittot.
3. Har laget en lagkassa kan du välja ”Belasta lagkassan”. Då bär laget kostnaden när utlägget betalas ut.
4. Välj ”Attestera”, eller avslå med ett skäl som medlemmen får se.

### Kostnadsställe och projekt {#booking}

Har föreningen sin bokföring i {product} bokförs utlägget på gruppens kostnadsställe, och på projektet om medlemmen valde ett. Stämmer det inte väljer du ”Ändra kostnadsställe och projekt” vid utlägget innan du attesterar. När utlägget är bokfört går det inte att ändra. Då flyttar du kostnaden med en verifikation.

## Gör en utbetalning {#new}

1. Öppna ”Utlägg”, välj fliken ”Utbetalningar” och sedan ”Ny utbetalning”.
2. Välj hur det ska betalas och vilken dag. Välj ”Visa” om du har ändrat något.
3. Gå igenom listan. Alla utlägg för samma person blir en betalning. Bocka ur det som ska vänta.
4. Välj ”Skapa utbetalningen”. Inga pengar har gått än.

Läs det som står i gult. Har någon bytt konto efter attesten, fråga personen på ett annat sätt än via mejl att det stämmer.

## Betala med en betalfil {#file}

Välj ”Ladda ner betalfilen”, läs in den i internetbanken och godkänn betalningen där. Du behöver tvåstegsverifiering och kan få logga in igen.

> **Prova en liten fil först.** Filen följer bankernas format pain.001, men den är inte prövad mot varje bank. Gör första gången en utbetalning med ett enda litet utlägg och se att banken tar emot den.

Filen innehåller fullständiga kontonummer. Ta bort den från datorn när banken har fått den. Tar banken inte emot filen kan du avbryta utbetalningen, eller betala efter listan.

## Betala för hand {#by-hand}

Välj ”Visa listan att betala efter”. Där står konto, belopp och meddelande för varje person. Varje visning loggas.

## Markera som betald {#paid}

När banken har betalat väljer du dagen och ”Markera som betald”. Då ser medlemmarna att pengarna är utbetalda. Har föreningen sin bokföring i {product} bokförs utbetalningen samtidigt.

Gick pengarna på ett annat sätt, till exempel kontant? Öppna ”Redan betalt på annat sätt” vid utlägget.
