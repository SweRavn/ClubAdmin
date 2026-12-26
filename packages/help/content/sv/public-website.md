---
id: public-website
title: Så fungerar föreningens öppna webbplats
summary: Slå på sidan, välj vad som syns, visa bara namn på dem som har sagt ja och ta bort någon.
guides: administrator 60, leader 80
permissions: club.public_pages.manage, group.public_page.manage
screens: /clubs/[clubId]/public-site, /groups/[groupId]/public-page
keywords: hemsida, webbsida, publik, trupp, logotyp, samtycke, ta bort namn
related: club-look, write-for-website, protected-identity, roles
updated: 2026-12-26
---

Webbplatsen kan läsas av alla på internet, utan inloggning. Den är avstängd tills någon i föreningen slår på den.

## Slå på sidan {#on}

Du behöver behörigheten ”Hantera föreningens webbsida”.

1. Öppna ”Administration” och sedan ”Webbplats”.
2. Välj utseende. Färger och logotyp är [föreningens egna](help:club-look). Skriv några rader under ”Om föreningen”.
3. Titta på ”Så här ser sidan ut”. Där är startsidan som andra kommer att se den.
4. Välj ”Visa sidan för alla”.

Med ”Stäng sidan” försvinner den genast. Kommer du till en sida som inte finns när du väljer ”Webbplats”? Då är öppna webbplatser avstängda för alla föreningar på den här servern.

## Vad visas? {#shown}

Sidan fylls på med det som redan finns i {product}. Under ”Innehåll” väljer du delar och ordning. Från början visas texten om föreningen, lagen och kontakterna. Evenemang, lediga platser och dokument lägger du till där. Tomma delar syns inte.

- **Lag och grupper** visas om du inte väljer bort dem under ”Lag på sidan”.
- **Evenemang** visas bara om någon har valt ”Visas” på evenemangets sida.
- **Dokument** visas bara om de är till för ”Alla (publik, även utan inloggning)”.
- **Nyheter** är det du och lagen skriver. [Så skriver du för webbplatsen](help:write-for-website).
- **Kontakter** lägger du in själv. Skriv föreningens adress, inte någons privata.

Under ”Lagens sidor” väljer du vad lagen får visa. Sedan bestämmer varje lag själv.

## Vems namn visas? {#people}

Bara den som har sagt ja visas med namn, i en trupp, som ledare eller som kontakt. Den som har skyddad identitet visas aldrig.

1. Styrelsen beslutar att föreningen ska fråga medlemmarna.
2. Den som får ”Ändra föreningens inställningar” skriver in beslutet på samma sida och väljer ”Fråga medlemmarna”.
3. Var och en svarar under ”Integritet och skydd” i kontomenyn.

- **Barn under 13 år:** en vårdnadshavare säger ja.
- **Från 13 år:** både den unga och en vårdnadshavare säger ja. Det gäller tills den unga fyller 16 i Sverige och 18 i Norge. Därefter svarar den unga själv. Den som svarar sist väljer ”Jag säger också ja” på webben.
- **Kontakter och ledare:** bara vuxna, och de svarar själva.

Vuxna visas med hela namnet, barn bara med förnamn. I en trupp visas också tröjnumret.

> Ingen ska känna sig tvungen. Säg inte till familjerna att alla andra har sagt ja.

## Vad kan ett lag visa? {#team}

Du behöver behörigheten ”Hantera lagets sida”.

1. Öppna laget, välj fliken ”Inställningar” och sedan ”Lagets sida”.
2. Välj ”Visas” eller ”Visas inte” vid ledare, trupp, resultat, kommande matcher och träningstider. Står det att föreningen inte har tillåtit något? Prata med den som sköter webbplatsen.
3. Skriv gärna något under ”Kort om laget”. Skriv inga barns namn där.

Ett barnlag väljer mellan ”Namn” och ”Tider och platser”. Båda går inte att visa. Då skulle vem som helst kunna läsa var ett barn är och när.

Ett resultat visas när matchen är avslutad och ni har räknat målen i {product}. Vill ni dölja ett enda resultat? Välj ”Visas inte” på matchens sida.

## Ta bort någon {#remove}

Den som vill bort öppnar ”Integritet och skydd” och väljer ”Ta tillbaka” vid ”Namn på föreningens öppna webbsida”. Kontakter och ledare gör det vid ”Namn och uppdrag på föreningens öppna webbsida”. En vårdnadshavare kan göra det för sitt barn. Namnet är borta nästa gång någon öppnar sidan. Det går också i appen.

Under ”Här syns du” på samma sida står var någon nämns i ett inlägg eller är med på en bild. Där tar man bort det själv.

Namn som någon har skrivit i texten om föreningen eller om laget försvinner inte av sig själva. Ändra texten.

Sökmotorer och andra kan ha kvar kopior. Dem kan föreningen inte ta tillbaka.
