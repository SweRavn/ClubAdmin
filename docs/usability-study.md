# Hur lätt är Laganda att använda?

Studie 2026-12-26. Webben gicks igenom i en webbläsare i telefonstorlek (360 px) som nio personer i demodatan. **Appen kunde inte köras här: den är bara läst i koden.** Inga riktiga användare har deltagit. Siffrorna är uppmätta; hur människor upplever dem är min bedömning. De 39 fynden finns i listan sist, arbetet i [P3.33](prompts/P3.33-easier-web.md) och [P3.34](prompts/P3.34-easier-app.md).

**Slutsats.** Grunden är bra och nästan allt går att göra. Problemet är att det vanligaste (svara, ta närvaro, betala, skriva till tränaren) har samma plats som det ovanliga. Det mesta löses genom att ta bort, flytta och slå ihop, inte genom att bygga nytt.

## De tio viktigaste ändringarna

1. **Tappa aldrig närvaro, och ge ledaren "Alla som svarat Kommer är här".** (W4, W5, A1) I dag: cirka 13 tryck och en sparaknapp längst ner. Lämnar man webbsidan före det är allt borta, utan varning. Appen ser ut att göra likadant. Spara varje tryck direkt.
2. **Fråga "Är det du eller ditt barn som ska vara med?" när någon följer en inbjudan.** (B3, B4) I dag blir föräldern själv spelare i laget, och hamnar sedan på en sida med tidszon och organisationsnummer.
3. **Gör sidhuvudet på telefon till en rad.** (W1, W2) Det tar 44 % av skärmen, och med dubbel textstorlek hela skärmen. Fyra platser ska alltid synas, resten ligger i en meny.
4. **Börja startsidan med "Väntar på dig".** (W3, B1, B2, A7) Matchen som behövde svar låg nästan tre skärmar ner. En obetald avgift på 1 200 kr nämndes inte alls. Obesvarat, obetalt och sådant som ska godkännas samlas överst, och rutan försvinner när den är tom.
5. **Låt svaret synas direkt, med större knappar i rad.** (W6, W7) På långsam uppkoppling händer inget synligt när man trycker Kommer, och ett svar gick förlorat när man bytte person direkt efteråt. Vi har redan bestämt att svar ska synas direkt (ADR 0055), men webben gör det inte.
6. **Korta Ny aktivitet till typ, dag, tid och plats.** (W8, W9, W10, A2) I dag 41 fält, förvalt som match, med motståndare även för träning. En etikett är dessutom fel: "timmar före start" över ett datum.
7. **Låt föräldrar skriva till ledarna.** (B5) Servern tillåter det redan, men knappen visas inte. Lägg "Skriv till ledarna" på aktiviteten och laget.
8. **Ett ord per sak.** (B6, B7, B8) Chatt heter också kanal, förening också klubb, och tvåstegsverifiering har fyra namn. Datum skrivs på tre sätt, ibland med "CET".
9. **Appen: det viktiga först.** (A3, A5, A6) Klockan på Schema. Avgifter ut ur Inställningar, där de ligger under "Säkerhet". När och var före knapparna på en aktivitet.
10. **Visa fel där man trycker, och ge genvägar till dem som sköter föreningen.** (W12, W11, W13, W14) Saknas tvåstegsverifiering händer inget synligt när man sparar, eftersom felet hamnar utanför skärmen. "Förfallet" ska gå att trycka på, "Ändra roll" ska finnas vid namnet och "Ställ in" ska inte ligga fem skärmar ner.

**Börja med fem små saker** som gör nytta på en gång: skrivknappen (7), etiketten "Svara senast" (6), felet utanför skärmen (10), svarsknapparna (5) och köknappen som visas för den som redan är med (B10).

## Webben

| Vem | Det som hindrar | Förslag |
|---|---|---|
| Förälder | Lång väg till det som ska besvaras och betalas; chattrummet visar ungefär ett meddelande (W20) | "Väntar på dig"; barnsäkerhetsrutan blir en rad som går att öppna |
| Ledare | Aktivitetssidan är 5,9 skärmar med 40 knappar; "Ställ in" meddelar alla utan att fråga (W11) | Ändra och Ställ in i en meny vid rubriken; fråga före inställt |
| Kassör | Beloppen är inte länkar; grupper väljs med "håll ned Ctrl", som inte finns på telefon (W15) | Länkar och kryssrutor |
| Ansvarig | Medlemslistan räknar upp varje saknat samtycke: 8,2 skärmar för 27 personer (W17) | "Saknar 4 samtycken" och ett filter |
| Alla | Sökningen hittar inte "lämna klubben", "tränare" eller "byta lösenord" (W19) | Fler ord, och en väg vidare när inget hittas |

Mindre viktigt: märken på varje rad i administrationen (W16), en familjesida på 6,8 skärmar (W18), 36 val för notiser (B9) och felsidor som inte säger vem som kan hjälpa (W21).

**Vad kan bli sämre?** En meny gömmer saker. Därför föreslår jag fyra synliga platser och inte bara en menyknapp. Korta formulär ger ett extra tryck för ovanliga val. Enklare att skriva till ledare kan ge ideella ledare mer att svara på, så meddelandet bör gå till alla ledare i laget.

## Appen (bara läst i koden)

Appen är på flera sätt längre än webben. Svaret syns direkt och skickas senare om nätet saknas, schemat finns utan nät och matchfälten visas bara för matcher. Det som återstår är mest ordningen:

- **Närvaro** (A1): samma ändring som på webben, genom den utkorg som redan finns.
- **Schema** (A3, A7): klocka och "3 väntar på svar" överst.
- **Mer och Inställningar** (A3): dela Mer i Att göra, Min familj och Föreningar.
- **Aktivitet och grupp** (A5, A6): När och Var först. Gruppen har upp till sexton lika knappar; behåll två och lägg resten under "Hantera laget".
- **Flikarna** (A4): symbol och text ihop. Det är ett antagande och bör prövas.
- **Hjälp** (A8): appen har nästan ingen väg till hjälpen, och 100 av 151 hjälpämnen saknar ännu text.

## Det som fungerar bra: behåll

- Man svarar med ett tryck, utan att öppna aktiviteten, och kan skriva en rad till ledarna.
- Hela familjen och alla föreningar finns i ett schema.
- Sidan för den som ännu inte har någon förening är tydlig: kod, sök eller skapa.
- Betalsidan har allt man behöver, med kopieringsknappar.
- Vid fel finns det man skrivit kvar, och en inställd aktivitet går att återställa.
- Attest med ett tryck, förvalda påminnelser och guiden för nya föreningar.
- Tangentbordsfokus och länken förbi menyn finns. Vanlig textstorlek ger ingen rullning i sidled.

## Vad andra har kommit fram till

Jag har **bara läst utdrag ur sökresultat**, inte hela sidorna.

- **Äldre lyckas mer sällan och ger upp tidigare.** 55 % av uppgifterna mot 75 % i en studie med 31 personer över 65 år (2013, så dagens siffror kan vara bättre). [Nielsen Norman Group](https://www.nngroup.com/articles/usability-seniors-improvements/)
- **Många vuxna klarar bara uppgifter med ett tydligt mål i en bekant miljö:** 43–50 % på eller under nivå 1 i 33 länder. OECD, Skills Matter (PIAAC).
- **Gömda menyer hittas mer sällan än synliga.** 179 deltagare; hur stor skillnaden är varierar mellan källorna. [Nielsen Norman Group](https://www.nngroup.com/articles/hamburger-menus/)
- **Antalet fält avgör mer än antalet steg** (Baymard). **En fråga i taget är lättare för osäkra och på telefon.** [GOV.UK](https://designnotes.blog.gov.uk/2015/07/03/one-thing-per-page/)
- **Symboler förstås bättre med text:** 88 % mot 60 %. [UserTesting](https://www.usertesting.com/blog/user-friendly-ui-icons/)
- **Tryckytor ska vara minst 24x24 px, och samma uppgift ska inte efterfrågas två gånger.** W3C, WCAG 2.2.
- **Liknande tjänster får klagomål** på svår navigering (Spond) och på att nästa match saknas på startsidan (TeamSnap). Enskilda recensioner, inte en undersökning. Inget hittades om svenska konkurrenter.

## Pröva med fem personer

Fem personer hittar de flesta stora problemen i ett sådant här test ([Nielsen Norman Group](https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/)). Eftersom grupperna är olika räcker det inte för alla roller: gör hellre om testet efter ändringarna än med fler på en gång.

**Vilka:** två föräldrar (helst en som tycker att datorer är svårt), en ledare, en kassör och en person över 65. Ingen som har sett Laganda.
**Hur:** 30 minuter var, på egen telefon, med demodata. Säg: "Det är Laganda vi prövar, inte du. Tänk högt." Hjälp inte förrän personen sagt "nu skulle jag ge upp".

| Uppgift (läs upp) | Klarat om | Prövar |
|---|---|---|
| "Ditt barn kan inte på lördag. Meddela laget." | rätt svar inom 1 minut | 3, 4, 5 |
| "Är du skyldig föreningen något?" | hittar avgiften utan hjälp | 4, 9 |
| "Du vill fråga tränaren om en sak." | hittar ett ställe att skriva | 7 |
| "Du fick den här länken för din dotter. Gå med." | dottern, inte föräldern, är med | 2 |
| Ledaren: "Lägg in en träning på torsdag. Ta sedan närvaro." | rätt typ, och närvaron är kvar | 1, 6 |
| Kassören: "Vem har inte betalat? Påminn dem." | når listan inom 2 minuter | 10 |

**Skriv upp:** klarade eller inte, tid, första trycket och ord som personen inte förstod. Fråga sist: "Hur lätt var det, 1–7? Vad var krångligast?" Faller två av fem på samma ställe ska det rättas.

Testet behövs särskilt för punkt 2, 3, 4, 6, 8 och 9. Punkt 1, 5 och 7 är rena fel och kan göras utan test.

## Det jag inte kunde bedöma

Appen i rörelse, iPhone, skärmläsare i praktiken, telefonens egna datumväljare, riktiga nät och gamla telefoner, samt hur riktiga människor förstår orden. Stor text är simulerad.

## Alla fynd

Hur allvarligt: 3 hindrar, 2 bromsar, 1 irriterar.

| Nr | Del | Allvar | Fynd | Underlag |
|---|---|---|---|---|
| A1 | app | 3 | Närvaromarkeringar tappas om man backar ur skärmen | läst i koden |
| A2 | app | 1 | Appens nya aktivitet är också förvald som match | läst i koden |
| A3 | app | 2 | Klockan och avgifterna ligger långt in | läst i koden |
| A4 | app | 1 | Flikarna saknar symboler | antaget |
| A5 | app | 2 | Aktiviteten visar tid och plats efter svar och ledarknappar | läst i koden |
| A6 | app | 2 | Gruppsidan har upp till sexton lika knappar | läst i koden |
| A7 | app | 2 | Obesvarat går inte att hoppa till i schemat | läst i koden |
| A8 | app | 2 | Hjälpen finns inte i appen | läst i koden |
| B1 | båda | 2 | Obetalda avgifter syns inte på startsidan | sett |
| B2 | båda | 2 | Ledare och styrelse får inte veta på startsidan vad som väntar | sett |
| B3 | båda | 3 | En förälder som tackar ja till inbjudan blir själv spelare | sett |
| B4 | båda | 2 | Efter att man gått med hamnar man på föreningens uppgifter | sett |
| B5 | båda | 2 | Föräldern kan inte skriva till tränaren från tränarens sida | sett |
| B6 | båda | 2 | Samma sak har flera namn | sett |
| B7 | båda | 1 | Föreningens egna rollnamn används inte överallt | sett |
| B8 | båda | 1 | Datum skrivs på tre sätt | sett |
| B9 | båda | 1 | Notisinställningarna har för många val | sett |
| B10 | båda | 2 | 'Ställ dig i kön' visas för den som redan är med | sett |
| W1 | webb | 2 | Sidhuvudet tar nästan halva mobilskärmen | sett |
| W2 | webb | 3 | Med stor text fyller sidhuvudet hela skärmen | sett |
| W3 | webb | 2 | Startsidan visar inte först det som väntar på svar | sett |
| W4 | webb | 3 | Närvaro som inte sparats försvinner utan varning | sett |
| W5 | webb | 2 | Ingen knapp för 'alla är här' | sett |
| W6 | webb | 2 | Svaret syns inte förrän servern svarat | sett |
| W7 | webb | 2 | Svarsknapparna är små och staplade på höjden | sett |
| W8 | webb | 2 | Formuläret Ny aktivitet är långt och börjar som match | sett |
| W9 | webb | 2 | Fel etikett på sista svarsdag | sett |
| W10 | webb | 2 | Formuläret för träningsserie visar alla upprepningar samtidigt | sett |
| W11 | webb | 2 | Ledarens aktivitetssida gömmer Ändra och Ställ in längst ner | sett |
| W12 | webb | 3 | Felet syns inte när tvåstegsverifiering saknas | sett |
| W13 | webb | 2 | Inget sätt att ändra en medlems roll i gruppen | sett |
| W14 | webb | 2 | Kassören kan inte trycka på Obetalt och Förfallet | sett |
| W15 | webb | 2 | Avgiftsplaner är svåra att fylla i | sett |
| W16 | webb | 1 | Administrationssidan är en lång lista med märken | sett |
| W17 | webb | 2 | Medlemslistan fylls av saknade samtycken | sett |
| W18 | webb | 1 | Familjesidan blandar vardag och ovanliga saker | sett |
| W19 | webb | 2 | Sökningen hittar inte vanliga ord och inte människor | sett |
| W20 | webb | 2 | Chattrummet visar nästan inga meddelanden på telefon | sett |
| W21 | webb | 1 | Sidor utan behörighet säger inte vem som kan hjälpa | sett |
