# Zbstn

Tidrapportering, fakturering och kostnader för ett enmansbolag – https://zebastianolsson.github.io/Zbstn/

Appen låter ägaren föra tid per kund och projekt, importera tid från dagboksanteckningar, hålla kundregister och företagsuppgifter, och skapa, utfärda och kreditera fakturor med PDF. Sidorna är Översikt (startsidan, med Att göra överst, kort, vad som återstår att fakturera och hopfällda diagram, och, när Drive är anslutet, kostnader och resultat i år och Pengar i bolaget (saldot minus moms och bolagsskatt som ännu inte är betalda)), Tidslinje (det som ska göras i bolaget och när, med avbockning och varning för det som är försenat), Tid, Import, Fakturor, Kostnader (kostnaderna och kvittona från Drive, per månad eller år och kategori, med det som behöver rättas), Moms (rutorna till momsdeklarationen för ett kalenderår eller räkenskapsår, räknade från fakturorna och, när Drive är anslutet, kostnaderna, med länkar till raderna), Underlag (samlar en periods fakturor, kostnader och moms i en ny mapp i Drive till redovisningskonsulten), Kunder och Inställningar.

- Webbapp av vanliga ES-moduler, utan ramverk och utan byggsteg. Publiceras med GitHub Pages från `main`.
- Inloggning och data: Supabase. Riktiga kunder, priser, timmar och fakturor finns bara där, aldrig i repot.
- Grafisk profil: `BRAND.md` och `css/tokens.css`.

## Databasen

Datan finns bara i Supabase. Sätt upp databasen så här:

1. Öppna SQL Editor i Supabase-projektet och kör `supabase/01_grund.sql` (New query, klistra in hela filen, Run).
2. Kör sedan `supabase/02_fakturering.sql` på samma sätt.
3. Kör sedan `supabase/03_drive.sql` på samma sätt.
4. Kör sedan `supabase/04_drive_spara.sql` på samma sätt.
5. Kör sedan `supabase/05_rakenskapsar.sql` på samma sätt.
6. Kör sedan `supabase/06_ping.sql` på samma sätt.
7. Kör sist `supabase/07_tidslinje.sql` på samma sätt.
8. Skapa kontot under Authentication → Users → Add user.
9. Stäng av `Allow new users to sign up` under Authentication, så att ingen annan kan skapa konto.

Att tänka på när skripten körs:

- `02_fakturering.sql` ska alltid köras efter `01_grund.sql`, `03_drive.sql` efter båda, `04_drive_spara.sql` efter alla tre och `05_rakenskapsar.sql` därefter. `06_ping.sql` är fristående. `07_tidslinje.sql` kräver bara `01_grund.sql`.
- Om `01_grund.sql` körs igen tas behörigheterna från `02_fakturering.sql`, `03_drive.sql`, `04_drive_spara.sql` och `05_rakenskapsar.sql` bort. Kör därför alltid alla fyra igen, i nummerordning, efter varje körning av `01_grund.sql`.
- `03_drive.sql` lägger till kolumnerna för kalkylarkets och kvittomappens Drive-id i inställningarna.
- `04_drive_spara.sql` lägger till mapparna och API-nyckeln för Spara i Drive samt tabellen som visar vilka fakturor som redan ligger i Drive. Stegen för Google finns i `docs/google-drive.md`.
- `05_rakenskapsar.sql` lägger till det första räkenskapsårets start och slut i inställningarna.
- `06_ping.sql` lägger till funktionen `zb_ping`, som bara svarar med klockslaget. Den är det enda som går att anropa utan inloggning.
- `07_tidslinje.sql` lägger till tabellen med tidslinjens uppgifter.
- Skripten tål att köras om på live-data. De skapar bara det som saknas, ersätter funktioner, regler och behörigheter, och tar aldrig bort data.
- `02_fakturering.sql` skapar också den privata Storage-fickan `fakturor` där fakturornas PDF:er sparas.
- Det är alltid säkert att köra `02_fakturering.sql` igen, även om en tidigare version av filen redan har körts. Den senaste versionen lägger till spärren mot fakturadatum efter idag, sparar bolagets uppgifter på varje utfärdad faktura och kontrollerar PDF:ens sökväg. Kör den en gång till om du körde den före den ändringen. Fakturor som redan utfärdats behåller sina uppgifter; en PDF som skapas för dem senare tar bolagets uppgifter från Inställningar.
- Nya databasändringar läggs i en ny numrerad SQL-fil i `supabase/` (`08_…sql` och så vidare), inte i de befintliga.

## Håll Supabase igång

Supabase pausar gratisprojekt vars databas används för lite under en vecka. `.github/workflows/hall-igang.yml` anropar därför `zb_ping` var fjärde timme. Det minskar risken men är ingen garanti. Körningarna syns under fliken Actions på GitHub, där det också går att köra den för hand (**Run workflow**). GitHub stänger av scheman i publika repon efter 60 dagar utan ändringar; jobbet försöker förhindra det, men har schemat ändå stängts av slås det på igen på samma sida.

## Räkenskapsår

Utan inställning räknar appen per kalenderår. Under Inställningar → Räkenskapsår skriver du det första räkenskapsårets start och slut; därefter är varje år tolv månader. Datumen går att ändra när som helst, och då räknas allt om.

- Resultat, Pengar i bolaget, Prognos och mål och Moms följer räkenskapsåret. Betalt i år och timdiagrammen följer kalenderåret.
- Det som är daterat före det första räkenskapsåret räknas till det första.
- I flikarna Mål och Skatt är **År** det år som räkenskapsåret slutar i. Skattebetalningar med ett tidigare år räknas till det första räkenskapsåret.
- Appen klarar inte att räkenskapsåret läggs om senare, efter det första året.

## Tidslinje

Sidan visar tre spår: Fakturering, Skatteverket och Bolag & bokslut. Uppgifter vars datum har passerat utan att de är klara visas i en varning.

- **Egna uppgifter** läggs till med Ny uppgift eller hämtas från kalkylarkets flik Bolagskalender (se [docs/google-drive.md](docs/google-drive.md)). Klicka på ringen för att bocka av och en gång till för att ångra.
- **Fakturering** följer tiden och fakturorna och bockas av av sig själv: när tiden är fakturerad och när fakturan är markerad som betald.
- **Räkenskapsåret** ger årets slut, årsstämma (inom sex månader) och årsredovisning (inom sju månader), räknat från Inställningar. Deklarationer och moms räknas inte fram, utan skrivs in som egna uppgifter.

## Google Drive

Kostnaderna och kvittona läses direkt från ägarens Google Drive, och appen kan också skapa nya filer i de mappar ägaren väljer (fakturor, säkerhetskopior och underlag till redovisningen). Appens kod ändrar eller raderar aldrig något i Drive. Engångsinställningen hos Google (projekt, klient-id och samtyckesskärm) beskrivs i [docs/google-drive.md](docs/google-drive.md). Klient-id:t läggs i `config.js` som `googleClientId`, och länkarna till kalkylarket och kvittomappen klistras in under Inställningar. Flikarna Saldo och Skatt ger Pengar i bolaget i Översikt, och fliken Bolagskalender går att hämta till Tidslinje (se samma dokument). Fliken Uppdrag ger avsnittet Uppdrag i Översikt: dina uppdrag, när de slutar och timmarna på dem, med en påminnelse i god tid före slutdatumet. Översikt visar också en prognos för året med mål från fliken Mål och beläggning.

Import kan också hämta dagboken från Drive: knappen **Hämta från Dagbok** läser kalkylarkets flik Dagbok och visar de dagar som appen inte har tid för i förhandsgranskningen. Inget importeras förrän du väljer det, och när det finns nya dagar visar Översikt en länk till Import. Se [docs/google-drive.md](docs/google-drive.md) för flikens rubriker.

## Före första riktiga fakturan

Låt bokföraren granska fakturans innehåll (uppgifter, momstext, betalningsvillkor och specifikation) innan den första riktiga fakturan utfärdas.

## Säkerhetskopia

All data finns bara i Supabase. Under Inställningar finns knappen "Ladda ned säkerhetskopia", och appen påminner när det var länge sedan.

- Kopian är en enda JSON-fil med namnet `zbstn-sakerhetskopia-ÅÅÅÅ-MM-DD.json`. Den innehåller företagsuppgifterna, kunderna, projekten, tiden, importerna och fakturorna med deras rader och specifikation.
- Fakturornas PDF-filer ingår inte. Ladda ned PDF:en för varje utfärdad faktura och kreditfaktura under Fakturor med "Ladda ned PDF" och spara den tillsammans med bokföringen, eftersom lagen kräver att fakturorna sparas.
- Appen har ingen återläsning. Filen är en kopia att spara på ett säkert ställe.

## Tester

```bash
npm install
npm test          # kärnlogik och användargränssnitt (Node och Playwright)
npm run test:db   # databastester
```

- `npm test` kör `node --test` på `tests/core` och `tests/ui`. Gränssnittstesterna startar appen i en riktig webbläsare (Playwright, installerat globalt) mot en påhittad Supabase och en påhittad Google.
- `npm run test:db` kräver en lokal Postgres 16. Skriptet `tests/db/run.sh` startar tjänsten, skapar rollen `zbstn_test` med lösenordet `zbstn_test` om den saknas och kör testerna mot den. Rollen och lösenordet är bara lokala testvärden. Varje testfil får en färsk databas med en Supabase-stub (`tests/db/supabase-stub.sql`) och alla filer i `supabase/` körda två gånger.
- Tester använder bara påhittade uppgifter, som `Kund AB` och `Exempelbolaget AB`.
