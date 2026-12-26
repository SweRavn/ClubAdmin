# Driftsättning steg för steg

Checklista för den som sätter upp Lagandas två servrar: en skarp och en för
test. Här står ordningen; detaljerna finns i guiderna som länkas.

## 0. Innan du börjar

- [ ] Två servrar i EU med Ubuntu 24.04: den skarpa med minst 4 vCPU,
      8 GB minne och 80 GB disk, testservern med minst 2 vCPU och 4 GB.
- [ ] En SSH-nyckel, skapad på din egen dator och inlagd när servern skapas:
      `ssh-keygen -t ed25519 -f ~/.ssh/laganda_server -C "laganda-prod"`
- [ ] Brandvägg: bara 22 (SSH), 80 och 443 öppna in.
- [ ] En e-postleverantör, med SMTP-adress, användare och lösenord.
- [ ] En lösenordshanterare för `.env`, nycklar och engångslösenord.
- [ ] Bestäm kontotyp hos Google Play tidigt (steg 6).

## 1. DNS

- [ ] Skarp server: `laganda.eu`, `api.laganda.eu`, `auth.laganda.eu` och
      `s3.laganda.eu`.
- [ ] Testserver: `test.laganda.eu`, `api.test.laganda.eu`,
      `auth.test.laganda.eu` och `s3.test.laganda.eu`.
- [ ] `updates.` framför båda serveradresserna, för appens uppdateringar
      (steg 6).
- [ ] SPF och DKIM enligt e-postleverantören, och DMARC
      (`_dmarc.laganda.eu`, börja med `v=DMARC1; p=none; rua=mailto:<din adress>`).

## 2. Testservern

Guide: [production.md, "The test server"](production.md#4-the-test-server).

- [ ] Installera Docker Engine med compose-tillägget, git och curl.
- [ ] Hämta koden till `/opt/laganda` ([production.md, "Install"](production.md#2-install)).
- [ ] Kör `scripts/install.sh` med `--test-server` och en `--test-login` per
      testare, till exempel `--test-login anna=du+anna@example.se`. De
      påhittade personerna finns som innehåll, men bara de du anger går att
      logga in som.
- [ ] Spara engångslösenorden: de skrivs ut en gång.
- [ ] Logga in en gång som operatör och kör `scripts/install.sh` igen, så får
      kontot sin operatörsroll.
- [ ] Kör `scripts/smoke.sh`.
- [ ] Slå på de automatiska säkerhetsuppdateringarna: installera `cosign`
      ([production.md, "Securing the server"](production.md#securing-the-server),
      punkt 4) och kör `sudo scripts/auto-updates.sh on`. Testservern
      uppdateras på måndagar, den skarpa på onsdagar.
- [ ] Spara `.env` i lösenordshanteraren.

## 3. Tvåstegsverifiering med riktiga telefoner

Checklista: [second-factor.md](second-factor.md).

- [ ] Google Authenticator först, sedan de andra i tabellen.
- [ ] Prova en säkerhetsnyckel, och att släppa in någon som tappat telefonen.

## 4. Den skarpa servern

- [ ] Samma som steg 2, men **utan** `--test-server` och `--test-login`, och
      med egna hemligheter. Webben ligger direkt på domänen:
      `--app-domain laganda.eu --api-domain api.laganda.eu
      --auth-domain auth.laganda.eu --s3-domain s3.laganda.eu`.
- [ ] Sätt `OPERATOR_CONTACT_EMAIL` i `.env`: adressen visas på `/privacy`.
- [ ] Spara `.env` i lösenordshanteraren. **Utan den går krypterade uppgifter
      inte att återskapa, inte ens från en säkerhetskopia.**
- [ ] Lägg till tvåstegsverifiering på ditt konto och på Zitadels
      administratör, och ha en andra administratör.

- [ ] Säkra servern: [production.md, "Securing the
      server"](production.md#securing-the-server), punkt 1–7. Gör det på
      testservern också.
- [ ] Slå på de automatiska säkerhetsuppdateringarna här också, med ett larm
      hos en tjänst utanför servern som säger till om de slutar fungera:
      `sudo scripts/auto-updates.sh on --ping-url <adress>`
      ([production.md](production.md#automatic-security-updates)).
- [ ] Installera med `--observability`, så att säkerhetslarmen fungerar, och
      koppla larmen till något du ser på telefonen.
- [ ] Slå på Renovate, Dependabot och skyddet av `main` på GitHub
      ([ärende 51](https://github.com/SweRavn/Laganda/issues/51)).

## 5. Säkerhetskopior, före den första riktiga medlemmen

Guide: [infra/backup/README.md](../../infra/backup/README.md).

- [ ] Tre låsta lagringsytor hos en annan leverantör än servrarnas: kopior, filer
      och granskningslogg. `pnpm ops:object-lock` ska godkänna dem.
- [ ] En låst lagringsyta till för serverns loggar, med en nyckel som bara får
      skriva: ["The logs outside the
      machine"](../../infra/docker/observability/README.md#the-logs-outside-the-machine).
- [ ] Valvet ([avsnittet "The vault"](../../infra/backup/README.md#the-vault)):
      en egen låst lagringsyta och en nyckel som bara får skriva.
- [ ] Skapa valvets två nyckelpar på **din egen dator** och förvara dem på
      olika ställen. Servern får bara de publika nycklarna. Tappas båda kan
      ingen läsa valvet.
- [ ] Kontrollera att serverns nyckel **nekas** att läsa och radera.
- [ ] Läs tillbaka en kopia på din egen dator:
      `pnpm ops:verify-vault --identity <nyckelfil>`
- [ ] Visa kontaktlistan över föreningarnas ansvariga på samma sätt:
      `pnpm ops:contact-list --identity <nyckelfil>`

## 6. Google Play

Du kan prova appen på en Androidtelefon mot testservern redan före Google Play:
[production.md, "Testing from a real phone"](production.md#testing-from-a-real-phone).

Guide: [google-play.md](google-play.md).

- [ ] Skapa ett utvecklarkonto. Ett nytt privatkonto måste ha minst 12
      testare i 14 dagar i sträck innan appen kan släppas till alla
      ([Google](https://support.google.com/googleplay/android-developer/answer/14151465)).
      Organisationskonton uppges slippa det; kontrollera hos Google.
- [ ] Läs igenom `https://laganda.eu/privacy` och ändra det som inte stämmer.
- [ ] Skapa uppladdningsnyckeln och lägg in den på GitHub.
- [ ] Slå på appens egna uppdateringar **före det första bygget**: nyckeln,
      certifikatet och adressen byggs in i appen, och en app som byggts utan dem
      kan bara uppdateras genom butiken
      ([production.md, "Updating the mobile app"](production.md#updating-the-mobile-app)).
- [ ] Bestäm ikonen före det första bygget: en ny ikon kräver en ny version i
      butiken.
- [ ] Bygg med **Android store bundle** på GitHub och ladda upp filen till
      intern testning.
- [ ] Lägg in fingeravtrycket från Google i serverns `.env`.

## 7. Klart för riktiga medlemmar

- [ ] `scripts/smoke.sh` är grön på den skarpa servern.
- [ ] Säkerhetskopian är läst tillbaka minst en gång.
- [ ] Incidentplanen är ifylld, utskriven och övad en gång:
      [incident.md](incident.md).
- [ ] Du har bestämt om lösenordens längd
      ([ärende 49](https://github.com/SweRavn/Laganda/issues/49)).
- [ ] Ett mejl från servern kommer fram och hamnar inte i skräpposten.
- [ ] Du vet hur du uppdaterar: [production.md, "Updating"](production.md#updating-fetch-back-up-migrate-switch).
      Prova alltid på testservern först.
