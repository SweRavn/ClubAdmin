---
id: keep-it-running
title: Så håller du driften igång
summary: Misslyckade jobb, säkerhetskopior, automatiseringar som krånglar och en databas som blir långsam.
guides: operator 30
screens: /ops/jobs, /ops/applets, /ops/backups, /ops/database, /ops/hosting
keywords: jobb, fel, backup, databas, automatisering, långsamt
related: operator-console
updated: 2026-12-26
---

Du behöver ”Drift” för det här.

## Jobb som har misslyckats {#jobs}

Mejl, påminnelser och städning sköts av jobb i bakgrunden. Varje jobb försöker flera gånger. Under ”Har misslyckats” står de som har gett upp, samlade efter orsak.

1. Ordna orsaken först. Står det till exempel ”det gick inte att nå en tjänst” behöver tjänsten komma igång.
2. Välj ”Kör igen”.
3. Behövs jobbet inte längre? Välj ”Ta bort”. Då görs det aldrig.

Mejl och notiser som inte kom iväg den senaste veckan står på samma sida. De skickas om med ”Skicka igen”.

Under ”Schemalagda jobb” ser du när varje jobb kördes. Står det ”Har inte körts i tid” på många rader står bakgrundsjobben förmodligen stilla.

## Automatiseringar som krånglar {#automations}

Under ”Automatiseringar hos föreningarna” ser du hur ofta varje automatisering misslyckas. Välj ”Pausa för alla” om en ställer till problem. Föreningarna ser att den är pausad.

När felet är ordnat väljer du ”Tillåt igen”. Varje förening slår sedan på sin själv.

## Säkerhetskopior {#backups}

Under ”Säkerhetskopior” ser du när varje del kopierades senast och när en kopia senast återställdes på prov. Att ta en kopia eller återställa görs på servern.

> En kopia som ingen har provat att återställa vet man ingenting om. Gör en provåterställning om det står att det är länge sedan.

## Databasen {#database}

Under ”Databasen” ser du vad som tar mest tid. Frågorna visas utan värden, så här finns inga personuppgifter. Det mesta är till för den som utvecklar {product}. Skicka det vidare om en fråga har blivit mycket långsammare.

Börjar disken bli full behöver servern mer plats.

## Vem som driver tjänsten {#hosting}

Längst ner på varje sida kan det stå vem som driver {product} här: namn, länk, en kort text och en logotyp. Ändra det under ”Vem som driver tjänsten”. Lämnar du fälten tomma visas ingenting.
