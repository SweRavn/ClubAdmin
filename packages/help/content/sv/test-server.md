---
id: test-server
title: Så testar du i appen mot testservern
summary: Vem som kan byta appen till testservern, hur bytet går till och hur rätten tas tillbaka.
guides: operator 40
screens: /ops/test-users
keywords: testserver, testare, app, byta, orange rad
related: operator-console, keep-it-running
updated: 2026-12-26
---

På testservern finns bara påhittade föreningar och personer. Där kan du prova nästa version utan att något händer på riktigt. Bara den som en operatör har valt ser bytet i appen.

## Byt till testservern och tillbaka {#switch}

1. Öppna ”Inställningar” i appen och välj ”Testservern”.
2. Läs frågan och välj ”Byt till testservern”. Appen startar om.
3. Logga in med det testkonto du har fått. Använd ett annat lösenord än ditt vanliga.

En orange rad överst visar att du är på testservern. Tryck på ”Tillbaka” i raden när du är klar. Då är du inloggad som vanligt igen.

Det du inte har hunnit skicka ligger kvar i telefonen. Det skickas när du är tillbaka.

Du får inga aviseringar från testservern i appen. Trycker du på en avisering från din riktiga förening går appen tillbaka och öppnar den där. Öppnar du en inbjudningslänk frågar appen först.

> Skriv inga riktiga uppgifter på testservern. Det gäller både dina egna och andras.

## Ge någon rätten {#give}

Du behöver ”Operatörer” för det här.

1. Öppna ”Testare i appen” i operatörskonsolen.
2. Fyll i adressen personen loggar in med, ett kort namn och varför. Välj sedan ”Ge rätten”.
3. Skapa en inloggning åt personen på testservern.

Personen ska vara minst 18 år, och födelsedatumet ska finnas i {product}. Går det inte får du samma svar oavsett varför. Varje försök sparas.

## Ta tillbaka rätten {#take-back}

Välj ”Ta tillbaka rätten” vid personen. Nästa gång appen startas på testservern går den tillbaka, och allt från testservern tas bort ur telefonen. Är appen igång märker den det inom ett dygn. Ta också bort inloggningen på testservern.
