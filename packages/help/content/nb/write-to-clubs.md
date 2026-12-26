---
id: write-to-clubs
title: Slik skriver du til klubbene
summary: Sikkerhetsmeldinger, avbrudd og nyheter, hvem som får dem, og hvordan du ser hvilke klubber som har bekreftet.
guides: operator 25
screens: /ops/messages, /ops/messages/new, /ops/messages/[messageId]
keywords: utsending, melding, hendelse, sikkerhet, bekrefte, kontaktliste, nyheter
related: operator-console, keep-it-running
updated: 2026-12-26
---

Du trenger «Utsendinger» for dette. Velg først hva det handler om:

- **Sikkerhet** går til alle ansvarlige i klubbene, også den som har slått av varsler. De blir bedt om å bekrefte at de har lest.
- **Drift** er til planlagte avbrudd og lignende.
- **Nyheter** kan hver enkelt slå av. Bare nyheter kan gå til alle medlemmer.

## Skriv og send {#send}

1. Åpne «Meldinger til klubbene», og velg «Skriv en melding». Har noe skjedd? Start fra malen for en sikkerhetshendelse.
2. Skriv på språkene mottakerne har. Velg «Lagre utkastet». Ingenting sendes ennå.
3. Skal bare noen klubber få den? Søk dem opp, og legg dem til.
4. Under «Hvem som får den» står det hvor mange den går til, og om det mangler tekst på et språk.
5. Les forhåndsvisningen. Skriv hvorfor du sender, og trykk på knappen.

En melding til alle medlemmer skal handle om noe som angår dem selv. Finnes det en annen operatør med «Utsendinger», må den godkjenne først.

> Det som er sendt, kan ikke trekkes tilbake eller endres. Ble noe feil? Skriv en ny melding.

## Hvem har bekreftet? {#confirmed}

Åpne meldingen. Der ser du hvor mange som har lest den, og hvilke klubber som ikke har bekreftet. Du ser aldri navnene på de ansvarlige. Det holder at én ansvarlig i hver klubb bekrefter.

Etter 24 timer får de ansvarlige i klubber som ikke har bekreftet, en påminnelse. Klubber som fortsatt mangler, ringer du.

## Telefonnumrene {#contacts}

Navn, e-post og telefon til de ansvarlige skrives hver natt til en kryptert liste utenfor serveren. Den kan bare åpnes med driftens egen nøkkel, på en datamaskin som har nøkkelen. Derfor finnes numrene også når alt ligger nede, men aldri i konsollen.

Den som har skjermet identitet, står der uten opplysninger. Nå personen gjennom noen andre i klubben.

Nederst på siden «Meldinger til klubbene» står det når listen sist ble skrevet. Står det at den ikke skrives, mangler serveren en kryptert reservekopi med driftens nøkkel.
