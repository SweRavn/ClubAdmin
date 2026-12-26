---
id: chart-of-accounts
title: Så lägger du till konton, kostnadsställen och projekt
summary: Bygg ut kontoplanen och följ kostnader per lag eller per cup, inte bara per konto.
guides: treasurer 65, board 72
permissions: club.accounting.manage, club.accounting.read
screens: /clubs/[clubId]/accounting/accounts, /clubs/[clubId]/accounting/objects
keywords: kontoplan, nytt konto, resultatenhet, dimension, bokföring, verifikation, huvudbok
related: follow-budget, pay-out-claims
updated: 2026-12-26
---

När du bokför en kostnad kan raden svara på tre frågor på samma gång.

- **Konto:** vad gick pengarna till? Hallhyra, domare eller bollar.
- **Kostnadsställe:** vem gäller det? Ett lag, en sektion eller kansliet.
- **Projekt:** vilken satsning hör det till? En cup, ett läger eller en renovering.

Kontot måste finnas på varje rad. Kostnadsställe och projekt är frivilliga.

## Lägg till ett konto {#add-account}

1. Öppna ”Administration”, sedan ”Bokföring”, och välj ”Kontoplan”.
2. Välj ”Lägg till konto”. Skriv ett nummer som inte redan används, och ett namn.
3. Låt typen stå på ”Föreslå efter numret”. I Sverige och Norge visar första siffran vad det är för slags konto.
4. Välj ”Lägg till kontot”.

Ett konto som ni inte använder längre gör du inaktivt under ”Ändra”. Då går det inte att välja, men det som redan är bokfört finns kvar. Ett konto som aldrig har använts kan du ta bort på samma ställe.

> Vissa konton bokför {product} själv på, till exempel för medlemsavgifter. De går att byta namn på, men inte att göra inaktiva.

## Lägg till kostnadsställen {#cost-centres}

1. Öppna ”Administration”, sedan ”Bokföring”, och välj ”Kostnadsställen och projekt”.
2. Välj ”Skapa kostnadsställen” för att göra ett för varje ikryssad grupp. Lagen hamnar under sin sektion.
3. Behöver ni fler, till exempel för kansliet, väljer du ”Lägg till kostnadsställe”.

## Lägg till ett projekt {#projects}

Under ”Lägg till projekt” skriver du ett namn, till exempel cupens. Du kan också välja evenemanget som projektet gäller. När projektet är slut gör du det inaktivt.

## Bokför med alla tre {#book}

1. Välj ”Ny verifikation” under ”Verifikationer”.
2. Välj konto på raden för kostnaden, och sedan kostnadsställe och projekt på samma rad. Bankraden behöver inget av dem.
3. Spara utkastet, bifoga kvittot och välj ”Bokför”.

## Se vad ett projekt har kostat {#follow}

Välj ”Intäkter och kostnader” vid projektet eller kostnadsstället. Ett kostnadsställe räknar med dem som ligger under det. Du kan också välja projekt i ”Rapporter”.

## Det som bokförs automatiskt {#automatic}

Utlägg får gruppens kostnadsställe av sig själva, och projektet om medlemmen eller den som attesterar väljer ett. Detsamma gäller lagkassans insättningar och utgifter, där den som skriver in posten kan välja projektet. Avgifter får gruppens kostnadsställe, men inget projekt. Anmälningsavgifter till evenemang får inget av dem. Vill du ha med en sådan kostnad i ett projekt gör du en verifikation som flyttar den: samma konto och samma kostnadsställe i både kredit och debet, med projektet bara på debetraden.
