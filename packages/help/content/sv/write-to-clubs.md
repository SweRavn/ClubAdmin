---
id: write-to-clubs
title: Så skriver du till föreningarna
summary: Säkerhetsmeddelanden, avbrott och nyheter, vem som får dem och hur du ser vilka föreningar som har bekräftat.
guides: operator 25
screens: /ops/messages, /ops/messages/new, /ops/messages/[messageId]
keywords: utskick, meddelande, incident, säkerhet, bekräfta, kontaktlista, nyheter
related: operator-console, keep-it-running
updated: 2026-12-26
---

Du behöver ”Utskick” för det här. Välj först vad det handlar om:

- **Säkerhet** går till alla ansvariga i föreningarna, också den som har stängt av notiser. De ombeds bekräfta att de har läst.
- **Drift** är till för planerade avbrott och liknande.
- **Nyheter** kan var och en stänga av. Bara nyheter kan gå till alla medlemmar.

## Skriv och skicka {#send}

1. Öppna ”Meddelanden till föreningarna” och välj ”Skriv ett meddelande”. Har något hänt? Börja från mallen för en säkerhetsincident.
2. Skriv på de språk som mottagarna har. Välj ”Spara utkastet”. Inget skickas än.
3. Ska bara några föreningar få det? Sök upp dem och lägg till dem.
4. Under ”Vem som får det” står det hur många det går till, och om en text saknas på något språk.
5. Läs förhandsvisningen. Skriv varför du skickar och tryck på knappen.

Ett meddelande till alla medlemmar ska handla om något som rör dem själva. Finns det en annan operatör med ”Utskick” måste den godkänna det först.

> Det som är skickat går inte att ta tillbaka eller ändra. Blev något fel? Skriv ett nytt meddelande.

## Vilka har bekräftat? {#confirmed}

Öppna meddelandet. Där ser du hur många som har läst det och vilka föreningar som inte har bekräftat. Du ser aldrig namnen på de ansvariga. Det räcker att en ansvarig i varje förening bekräftar.

Efter 24 timmar får de ansvariga i föreningar som inte har bekräftat en påminnelse. Föreningar som fortfarande saknas ringer du.

## Telefonnumren {#contacts}

Namn, e-post och telefon till de ansvariga skrivs varje natt till en krypterad lista utanför servern. Den går bara att öppna med driftens egen nyckel, på en dator med nyckeln. Därför finns numren också när allt ligger nere, men aldrig i konsolen.

Den som har skyddad identitet står med utan uppgifter. Nå den personen genom någon annan i föreningen.

Längst ner på sidan ”Meddelanden till föreningarna” står det när listan skrevs senast. Står det att den inte skrivs saknar servern en krypterad reservkopia med driftens nyckel.
