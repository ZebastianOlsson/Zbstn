# Spara i Drive – design

Ägaren valde väg A 2026-12-10 ("kör på A"). Designen är inte godkänd än.

## Varför
Ägaren vill hantera så mycket som möjligt i sin Google Drive. Appen ska visa allt på ett ställe. Ägaren har redan två mappar i Drive:
- en **fakturamapp**, där ägaren själv har lagt en nedladdad faktura och där det också finns en undermapp från redovisningskonsulten;
- en **säkerhetskopiemapp**, där ägaren själv har lagt en nedladdad säkerhetskopia.

I dag laddar ägaren ner fakturornas PDF:er och säkerhetskopian för hand och lägger in dem i mapparna. Appen ska göra det i stället.

## Mål
- **Faktura-PDF:er sparas automatiskt.** När en faktura eller kreditfaktura utfärdas sparas dess PDF i fakturamappen.
  - Filnamnet är `pdfFileName(inv)`, alltså `Faktura-7.pdf` eller `Kreditfaktura-8.pdf`.
  - Det sker direkt efter att PDF:en har sparats i appen (`ensurePdf`).
- **Synka till Drive.** Sidan Fakturor visar raden "N fakturor finns inte i Drive", med knappen **Synka till Drive**.
  - Knappen sparar varje faktura som inte är ett utkast och som ännu inte har sparats i Drive av appen. Det gäller både fakturor och kreditfakturor, oavsett om de är betalda, förfallna eller krediterade (mitt beslut).
  - Det gäller också fakturor som utfärdades innan funktionen fanns.
  - Raden syns bara när fakturamappen är vald och N > 0.
- **Säkerhetskopia i Drive.** Kortet Säkerhetskopia i Inställningar får knappen **Spara i Drive**.
  - Knappen bygger samma JSON som nedladdningen och sparar den i säkerhetskopiemappen med samma filnamn (`backupFileName`).
  - Varje tryck skapar en ny fil. Två tryck samma dag ger två filer med samma namn, och det accepteras (mitt beslut).
  - En fil över 5 MB sparas inte. Då visas "Säkerhetskopian är för stor för att sparas i Drive. Ladda ned den i stället." Dagens kopia är ungefär 0,1 MB (mitt beslut).
  - Säkerhetskopian tar med de nya kolumnerna och tabellen, inklusive API-nyckeln, som inte är hemlig. Appen har ingen återställning som behöver ändras.
  - Den sätter `last_backup_at` precis som nedladdningen.
  - Knappen **Ladda ned säkerhetskopia** finns kvar.
- **Välj mapp.** Kortet Google Drive i Inställningar får två rader, **Fakturamapp** och **Säkerhetskopiemapp**.
  - Varje rad har knappen **Välj mapp**, som öppnar Googles mappväljare (Google Picker).
  - Raden visar den valda mappens namn som en länk till mappen, och annars "Ingen mapp vald".
  - Namnet kommer från väljaren och sparas i databasen tillsammans med id:t. Raden fungerar därför även när Drive inte är anslutet (mitt beslut).
- **Appen rör aldrig ägarens egna filer.** Den nya behörigheten används bara för att skapa nya filer i de valda mapparna. Appen ändrar och raderar ingenting i Drive. Läsningen av kalkylarket och kvittomappen fortsätter som i dag, med de läsande behörigheterna.

## Icke-mål
- Appen läser inte ägarens egna filer i mapparna. Den kan därför inte se om en faktura redan har lagts dit för hand, och en sådan blir dubbel. Ägaren tar bort sin egen kopia.
- Appen upptäcker inte om ägaren raderar eller flyttar en fil som appen har sparat. Den sparar inte filen igen.
- Byter ägaren fakturamapp flyttas inget. Bara fakturor som ännu inte har sparats hamnar i den nya mappen.
- Ingen automatisk säkerhetskopia på schema, eftersom appen inte har någon server. Påminnelsen på Översikt finns kvar.
- Kvitton och kalkylarket berörs inte.

## Anti-mål
- Appen får aldrig ha behörighet att läsa eller ändra hela Drive.
- Utfärdandet av en faktura får aldrig misslyckas eller ångras för att Drive inte svarar. Drive är ett tillägg efteråt.
- Inga riktiga Drive-id:n, API-nycklar eller fakturor i repot.

## Vägar som övervägdes
- **A. `drive.file` och Googles mappväljare. Vald av ägaren.**
  - Appen får bara tillgång till filer den själv skapar och till mappar som ägaren pekar ut i väljaren.
  - Filerna hamnar direkt i ägarens mappar.
  - Ägaren behöver en API-nyckel för väljaren, som skapas en gång i Google Cloud.
- **B. `drive.file` och mappar som appen skapar.** Ingen API-nyckel behövs, men filerna hamnar en nivå ner, eftersom ägaren flyttar in appens mapp i sin egen.
- **C. Hela `drive`.** Inget extra steg, men appen skulle kunna ändra och radera allt i Drive. Det strider mot anti-målet.

## Hur det byggs
- **Behörighet.** `GOOGLE_SCOPES` i `js/google.js` får `https://www.googleapis.com/auth/drive.file` utöver de två läsande behörigheterna.
  - En token utan den nya behörigheten räknas som "Anslut Drive igen", som i dag.
  - Kommentaren överst i `google.js` uppdateras: appen läser som förut och skapar dessutom filer.
- **Mappväljaren.** Den laddas från `https://apis.google.com/js/api.js` med `gapi.load('picker')`.
  - Vyn visar bara mappar (`DocsView(ViewId.FOLDERS)` med `setSelectFolderEnabled(true)` och mime-typen för mappar).
  - Väljaren får tre värden:
    - `setOAuthToken`: ägarens token;
    - `setDeveloperKey`: API-nyckeln;
    - `setAppId`: projektnumret, som är siffrorna före första bindestrecket i `googleClientId`.
  - Det ägaren väljer ger appen åtkomst till just den mappen, och åtkomsten består.
- **Uppladdning.** Filen skickas med `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`.
  - Metadatan är `{ name, mimeType, parents: [mapp-id] }`.
  - Svaret ger filens id.
  - För en faktura hämtas PDF:en från lagringsfickan `fakturor`. Den skapas först med `ensurePdf` om den saknas.
- **API-nyckeln (mitt beslut).** Ägaren klistrar in nyckeln i kortet Google Drive, och den sparas i `company_settings.google_api_key`.
  - Den ligger alltså inte i repot. Repots regel är att bara Supabase-adressen, den publika nyckeln och Googles klient-id får ligga där.
  - Nyckeln är inte hemlig. Den begränsas i Google Cloud till appens adress och till Picker API.
- **Databasen.** En ny fil, `supabase/04_drive_spara.sql`, som går att köra flera gånger och följer mönstret i `03_drive.sql`.
  - `company_settings` får tre kolumner med samma id-kontroll som i 03:
    - `invoices_folder_id`
    - `backups_folder_id`
    - `google_api_key`, med en egen formatkontroll: `^[A-Za-z0-9_-]{20,100}$`.
  - `company_settings` får också två namnkolumner: `invoices_folder_name` och `backups_folder_name`. De är text, högst 200 tecken.
  - Ny tabell `invoice_drive_files`. Den hålls skild från `invoices`, eftersom utfärdade fakturor är låsta av `invoices_block_issued`. Kolumner:
    - `invoice_id`: primärnyckel, refererar `invoices`;
    - `owner_id`
    - `drive_file_id`
    - `folder_id`
    - `saved_at`
  - Radnivåskyddet (RLS) är som på appens andra tabeller: ägaren läser och lägger till sina egna rader. Uppdatering och radering är inte tillåtna.
  - `BACKUP_TABLES` får den nya tabellen.
- **När fakturan utfärdas.** Två villkor ska vara uppfyllda: Drive är anslutet med giltig token, och fakturamappen är vald. Då sparas PDF:en i Drive och en rad skrivs i `invoice_drive_files`.
  - Misslyckas det visas "Fakturan är utfärdad, men den kunde inte sparas i Drive. Använd Synka till Drive på Fakturor."
  - Är Drive inte anslutet görs ingenting. Fakturan räknas då med i "N fakturor finns inte i Drive".
  - Misslyckas PDF:en (`PDF_FAILED`) görs inget försök mot Drive. Bara PDF-meddelandet visas, och Synka tar fakturan senare, eftersom den kör `ensurePdf`.
- **Synka.** Fakturorna sparas en i taget, i nummerordning, och knappen spärras under tiden (`busy`).
  - Varje faktura får sin rad i `invoice_drive_files` direkt efter uppladdningen.
  - Stoppar ett fel synkningen visas felet, och det som redan är sparat är kvar. Nästa tryck fortsätter med resten.
  - Avbryts körningen mellan uppladdning och rad kan en fil bli dubbel. Det accepteras.
- **Felmeddelanden** (nya koder i `GoogleError`):
  - Mappen finns inte eller kan inte nås (404): "Mappen hittades inte i Drive. Välj mappen igen i Inställningar."
  - Behörigheten saknas (403 på grund av behörighet, eller en token utan `drive.file`): "Anslut Drive igen."
    - En token från före uppdateringen räknas som ansluten tills den går ut. Därför tolkar uppladdningen själv 403 och 404 och litar inte bara på `isConnected`.
  - Ingen API-nyckel: väljaren öppnas inte, och raden säger "Lägg in API-nyckeln först."
- **Testerna.** Den falska Google-modulen i `tests/ui/google.js` får en falsk väljare och falsk uppladdning. Inga riktiga id:n eller nycklar.

## Ägarens steg (skrivs i `docs/google-drive.md`)
1. I Google Cloud slår ägaren på **Google Picker API** i samma projekt som inloggningen.
2. Ägaren skapar en **API-nyckel** och begränsar den:
   - webbadresser: `https://zebastianolsson.github.io/*`;
   - API: Google Picker API.
3. Under OAuth-samtyckesskärmen, Dataåtkomst, lägger ägaren till behörigheten `.../auth/drive.file`.
4. Ägaren kör `supabase/04_drive_spara.sql` i Supabase.
5. I appens Inställningar klistrar ägaren in API-nyckeln, ansluter Drive igen och väljer de två mapparna.

## Lämnas till byggaren
Layout och texter som inte står här, med BRAND.md och de befintliga korten som mall. Testernas uppdelning. Exakt hur väljarens skript laddas och fångas i testerna.
