# Spara i Drive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faktura-PDF:er och säkerhetskopior sparas i två mappar i ägarens Drive. Mapparna väljs med Googles mappväljare, och appen använder behörigheten `drive.file`.

**Architecture:**
- **Databasen:** en ny SQL-fil ger `company_settings` mappar och API-nyckel, och tabellen `invoice_drive_files` som minns vad som har sparats.
- **`js/google.js`:** får två funktioner, `createFile` (uppladdning) och `pickFolder` (Picker).
- **`js/driveSave.js`:** en ny datamodul som knyter ihop PDF, uppladdning och databasrad.
- **Vyerna:** Inställningar, Fakturor och fakturasidan använder modulen.

**Tech Stack:**
- Rena ES-moduler utan byggsteg.
- Supabase (PostgREST och Storage).
- Google Identity Services, Google Picker och Drive API v3.
- Tester:
  - `node --test`;
  - Playwright via `tests/ui/harness.js` och `tests/ui/google.js`;
  - Postgres 16 med `npm run test:db`.

**Spec:** `docs/superpowers/specs/2026-12-10-spara-i-drive-design.md`

## Global Constraints

- Allt användaren ser är på svenska och följer BRAND.md. Använd befintliga klasser och komponenter: `zb-card`, `zb-btn`, `busy`, `showError`, `clearError`, `errorText`.
- **Privat information:**
  - Inga riktiga Drive-id:n, API-nycklar, kundnamn, belopp, e-postadresser eller organisationsnummer i kod, tester, dokument eller commits.
  - Påhittade värden ser ut som `AbC_123-xyzAbC_123-xyz` eller `Fold3r_Id-0123456789`. API-nyckeln i tester är `AIzaTEST_fake-key_0123456789`.
- **Repot får bara innehålla** Supabase-adressen, den publika nyckeln och Googles klient-id. API-nyckeln sparas i `company_settings.google_api_key`, aldrig i `config.js`.
- **Pengar:** heltal i öre. Inga `Intl`, `toLocaleString`, `toFixed` eller `Math.round` på pengar. Datum skrivs ÅÅÅÅ-MM-DD.
- **Behörigheter:** `GOOGLE_SCOPES` blir exakt:
  `https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/drive.file`
- **Ändra aldrig i Drive.** Appen anropar bara `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id`. Inga PATCH- eller DELETE-anrop mot Drive.
- **Utfärdandet får aldrig misslyckas** för att Drive inte svarar. Drive-steget körs efter `ensurePdf` och fångar alla sina fel.
- **Tester:**
  - Varje uppgift slutar med `npm test` utan fel: `# fail 0`.
  - Uppgifter som rör SQL kör dessutom `npm run test:db` med `# fail 0`.
  - Drive-token i UI-tester läggs in med `context.addInitScript`, aldrig med `evaluate` följt av en omladdning.
- **Commit:** avslutas exakt med:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_011Gd3mKzHCYzHE7vy3bECDM
  ```
  Ingen `--no-verify`. Inga modellnamn i kod, kommentarer eller dokument.

## Review Focus

1. **Token utan `drive.file`.** En token från före uppdateringen räknas som ansluten, men uppladdningen får 403.
   - Ägaren ska se "Anslut Drive igen."
   - Fakturan ska ändå vara utfärdad.
   - Tester: Task 2 och Task 5.
2. **Mappen är raderad eller flyttad till papperskorgen.** Uppladdningen får 404.
   - Ägaren ska se "Mappen hittades inte i Drive. Välj mappen igen i Inställningar." både vid synk och vid säkerhetskopia.
   - Tester: Task 2, Task 4 och Task 5.
3. **Synk som stoppar halvvägs.** Faktura 2 av 3 misslyckas.
   - Faktura 1 ska vara sparad och ha sin rad i databasen.
   - Raden ska visa att 2 fakturor saknas, och ett nytt tryck ska fortsätta.
   - Tester: Task 3 och Task 5.
4. **`04_drive_spara.sql` har inte körts.** PostgREST svarar 404 på `invoice_drive_files` och de nya kolumnerna saknas.
   - Fakturor och fakturasidan ska fungera som förut, utan synkrad.
   - Inställningar ska visa texten "Kör supabase/04_drive_spara.sql…".
   - Tester: Task 4 och Task 5.
5. **Mappväljaren stängs utan val.** Ingenting sparas och ingenting ändras på sidan. Test i Task 4.

---

### Task 1: Databasen och säkerhetskopians tabeller

**Files:**
- Create: `supabase/04_drive_spara.sql`
- Create: `tests/db/drive_spara.test.js`
- Modify: `js/core/backup.js` (`BACKUP_TABLES`)
- Modify: `js/views/settings.js:16` (`ORDER`)
- Modify: `tests/core/backup.test.js` och `tests/db/omkorning.test.js`, om den listar filerna

**Interfaces:**
- **Produces, i `company_settings`:**

  | Kolumn | Typ | Kontroll |
  |---|---|---|
  | `invoices_folder_id` | text | `~ '^[A-Za-z0-9_-]{10,200}$'` |
  | `backups_folder_id` | text | `~ '^[A-Za-z0-9_-]{10,200}$'` |
  | `invoices_folder_name` | text | `char_length(...) between 1 and 200` |
  | `backups_folder_name` | text | `char_length(...) between 1 and 200` |
  | `google_api_key` | text | `~ '^[A-Za-z0-9_-]{20,100}$'` |

  Alla fem är nullbara.
- **Produces, tabellen `public.invoice_drive_files`:**
  - `invoice_id`: primärnyckel, samma typ som `invoices.id`, `references public.invoices(id)`;
  - `owner_id`: samma typ och standardvärde som `owner_id` på appens andra tabeller;
  - `drive_file_id text not null`, med id-kontrollen;
  - `folder_id text not null`, med id-kontrollen;
  - `saved_at timestamptz not null default now()`.
- **Behörigheter på `invoice_drive_files`:**
  - RLS är påslaget.
  - `authenticated` får `select` och `insert` på sina egna rader.
  - `insert` kräver att fakturan tillhör ägaren och att dess `status <> 'draft'`.
  - Ingen får `update` eller `delete`. `anon` får ingenting.
- **Behörigheter på de nya kolumnerna i `company_settings`:** `insert` och `update` för `authenticated`, enligt mönstret i `03_drive.sql`. Först `revoke`, sedan `grant`.
- **I appen:**
  - `BACKUP_TABLES` får `'invoice_drive_files'` sist.
  - `ORDER` i `settings.js` får `invoice_drive_files: 'invoice_id'`.

- [ ] **Step 1: Skriv de failande databastesterna i `tests/db/drive_spara.test.js`.** Mönstret är `tests/db/drive.test.js`, och hjälparna för utfärdade fakturor finns i `tests/db/utfarda.test.js` och `helpers.js`.
  - `04: mappar, namn och nyckel sparas och läses av ägaren`
  - `04: fel format nekas`: `23514` för vart och ett av fallen:
    - `google_api_key = 'kort'`
    - `google_api_key = 'a b'.repeat(10)`
    - `invoices_folder_name = 'x'.repeat(201)`
    - `invoices_folder_name = ''`
    - `backups_folder_id = 'a/b c'`
  - `04: B ser inte A:s rader`, för både `company_settings` och `invoice_drive_files`.
  - `04: ägaren kan registrera en utfärdad faktura en gång`:
    - första insert lyckas;
    - andra insert för samma `invoice_id` ger `23505`.
  - `04: utkast och andras fakturor nekas`: insert för ett utkast nekas, och B:s insert för A:s faktura nekas. Båda med `42501`, eller det RLS-fel `helpers.js` redan använder.
  - `04: rader kan inte ändras eller tas bort`: `update` och `delete` som A ger `42501`.
  - `04: filen tål att köras igen`: 04 körs två gånger och data finns kvar. Samma sak när 01 körs, sedan 03 och sedan 04.
- [ ] **Step 2: Kör testerna och se dem misslyckas.** `npm run test:db` ska ge FAIL i `drive_spara.test.js`.
- [ ] **Step 3: Skriv `supabase/04_drive_spara.sql`.**
  - Huvudet ska ha samma form som i 03:
    - körs efter 01, 02 och 03;
    - körs alltid igen efter 01;
    - tål omkörning;
    - tar aldrig bort data.
  - Använd `if not exists`, `drop policy if exists` och liknande.
- [ ] **Step 4: Uppdatera `BACKUP_TABLES`, `ORDER` och `tests/core/backup.test.js`** så att listan innehåller den nya tabellen.
- [ ] **Step 5: Kör båda testsviterna.** `npm run test:db` och `npm test` ska båda ge `# fail 0`.
- [ ] **Step 6: Commit** med meddelandet `Spara i Drive: databasen` och trailern.

### Task 2: Uppladdning och mappväljare i google.js

**Files:**
- Modify: `js/google.js`
- Modify: `tests/ui/google.js` (den påhittade Google)
- Test: `tests/ui/google.test.js`

**Interfaces:**
- **`GOOGLE_SCOPES`** enligt Global Constraints. `FAKE_GOOGLE_SCOPES` i `tests/ui/google.js` får samma tre behörigheter.
- **Nya koder i `MESSAGES`:**
  - `folder_missing`: `'Mappen hittades inte i Drive. Välj mappen igen i Inställningar.'`
  - `drive_full`: `'Din Google Drive är full.'`
  - `no_api_key`: `'Lägg in API-nyckeln först.'`
  - `too_large`: `'Säkerhetskopian är för stor för att sparas i Drive. Ladda ned den i stället.'`
- **`createGoogle({ ..., loadPicker })`.** `loadPicker` är en ny valfri parameter som standard laddar `https://apis.google.com/js/api.js` och kör `gapi.load('picker')`. Den svarar med `window.google.picker`. Laddningen sker en gång, som `loadOnce`.
- **`createFile(folderId: string, { name: string, mimeType: string, bytes: Uint8Array | Blob }) → Promise<{ id: string }>`**
  - Anropet är `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id`.
  - Rubriken är `Authorization: Bearer`.
  - Kroppen är `multipart/related`, med JSON-delen `{ name, mimeType, parents: [folderId] }` och fildelen.
  - Felen:

    | Svar | Kod | Sidoeffekt |
    |---|---|---|
    | Ingen giltig token | `not_connected` | |
    | 401 | `expired` | token tas bort |
    | 403 med `error.errors[0].reason === 'storageQuotaExceeded'` | `drive_full` | |
    | 403 med reason som innehåller `rateLimit` | `unreachable` | |
    | Annan 403 | `expired` | token tas bort |
    | 404 | `folder_missing` | |
    | Nätfel eller annat svar | `unreachable` | |
- **`pickFolder(apiKey: string) → Promise<{ id: string, name: string } | null>`**
  - Den anropas från ett klick.
  - Utan `apiKey` kastas `no_api_key`. Utan giltig token kastas `not_connected`.
  - Väljaren byggs så här:
    - `new picker.DocsView(picker.ViewId.FOLDERS)` med `setSelectFolderEnabled(true)`, `setIncludeFolders(true)` och `setMimeTypes('application/vnd.google-apps.folder')`;
    - `PickerBuilder` med `addView`, `setOAuthToken(token)`, `setDeveloperKey(apiKey)`, `setAppId(clientId.split('-')[0])`, `setLocale('sv')` och `setCallback`.
  - Svaret:
    - `action === picker.Action.PICKED` ger `{ id: docs[0].id, name: docs[0].name }`;
    - `picker.Action.CANCEL` ger `null`.
- **Returobjektet** får `createFile` och `pickFolder`.
- **Den påhittade Google (`createFakeGoogle`):**
  - Den svarar också för värden `apis.google.com`. `/js/api.js` ger ett skript med påhittade `gapi.load` och `google.picker`, med `DocsView`, `ViewId`, `PickerBuilder` och `Action`.
  - Byggarens inställningar sparas i `window.__zbFakeGoogle.pickers`.
  - Vid `setVisible(true)` hämtas svaret från `https://apis.google.com/fake/picker`.
  - Ny option `picker`: `{ id, name }` eller `null` (avbrutet). Standardvärdet är `{ id: 'Fold3r_Id-0123456789', name: 'Fakturor' }`.
  - Ny option `upload(req) → { status, json }` för `www.googleapis.com/upload/drive/v3/files`. Standard: `{ json: { id: 'F1le_Id-0123456789' } }`.
  - `req.bytes` är kroppen som Buffer.

- [ ] **Step 1: Skriv de failande testerna i `tests/ui/google.test.js`.** Testerna körs i Node med påhittad `fetch`, `storage` och `loadPicker`.
  - `createFile: skickar till mappen med token`:
    - URL:en är exakt uppladdningsadressen;
    - metoden är POST och rubriken `Bearer test-google-token`;
    - kroppen innehåller `"parents":["Fold3r_Id-0123456789"]` och `"name":"Faktura-7.pdf"`;
    - svaret är `{ id: 'F1le_Id-0123456789' }`.
  - `createFile: 404 ger folder_missing`
  - `createFile: 403 utan drive.file ger expired och tar bort token`:
    - kroppen är `{ error: { errors: [{ reason: 'insufficientPermissions' }] } }`;
    - koden är `expired`;
    - `storage.getItem('zb.google') === null`.
  - `createFile: full Drive ger drive_full`
  - `createFile: nätfel ger unreachable`
  - `createFile: utan token ger not_connected`. Testet kontrollerar också att `fetch` inte anropas.
  - `pickFolder: utan nyckel ger no_api_key`
  - `pickFolder: vald mapp`:
    - svaret är `{ id, name }`;
    - byggaren fick `developerKey === 'AIzaTEST_fake-key_0123456789'`, `appId === 'test'` och `oauthToken === 'test-google-token'`.
  - `pickFolder: avbruten ger null`
  - Uppdatera befintliga tester som jämför behörighetslistan.
- [ ] **Step 2: Kör testerna och se dem misslyckas.** `TZ=Europe/Stockholm node --test tests/ui/google.test.js` ska ge FAIL för de nya testerna.
- [ ] **Step 3: Implementera i `js/google.js` och uppdatera kommentaren överst.** Appen läser som förut och skapar dessutom nya filer i mappar som ägaren har valt.
- [ ] **Step 4: Utöka `tests/ui/google.js`** enligt Interfaces.
- [ ] **Step 5: Kör hela sviten.** `npm test` ska ge `# fail 0`.
- [ ] **Step 6: Commit** med meddelandet `Spara i Drive: uppladdning och mappväljare` och trailern.

### Task 3: Datamodulen driveSave och gemensam PDF-rendering

**Files:**
- Create: `js/pdf/browser.js`. Den tar över `loadFonts` och `renderPdf` från `js/views/invoiceDetail.js:34-62`.
- Modify: `js/views/invoiceDetail.js`, som importerar `renderPdf` därifrån.
- Create: `js/driveSave.js`
- Test: `tests/core/driveSave.test.js`

**Interfaces:**
- **Consumes:**
  - `google.createFile` från Task 2, och `GoogleError('too_large')`;
  - `ensurePdf`, `pdfFileName` och `PDF_BUCKET` från `js/invoiceData.js`;
  - `api.signedUrl`;
  - `buildBackup`, `BACKUP_TABLES` och `backupFileName` från `js/core/backup.js`.
- **Produces:**
  - **`renderPdf(doc) → Promise<Uint8Array>`** från `js/pdf/browser.js`.
  - **`readDriveTargets(api) → Promise<DriveTargets | null>`**
    - `DriveTargets = { invoicesFolderId, invoicesFolderName, backupsFolderId, backupsFolderName, apiKey }`. Ett värde som saknas är `null`.
    - Svaret är `null` när kolumnerna saknas, alltså när 04 inte har körts. Felet loggas med `console.error`.
  - **`missingInvoices(api) → Promise<{ id, number, is_credit_note, status }[]>`**
    - Alla fakturor som inte är utkast och saknar rad i `invoice_drive_files`, sorterade på `number`.
    - Två anrop: `invoices?select=id,number,is_credit_note,status&status=neq.draft&order=number` och `invoice_drive_files?select=invoice_id`.
  - **`saveInvoiceToDrive(api, google, invoiceId, folderId, { render = renderPdf, fetch = globalThis.fetch } = {}) → Promise<void>`**
    1. `ensurePdf` ger sökvägen.
    2. Den signerade adressen (60 s) hämtas med `fetch` och ger bytes.
    3. `google.createFile(folderId, { name: pdfFileName(inv), mimeType: 'application/pdf', bytes })` laddar upp filen.
    4. `api.insert('invoice_drive_files', { invoice_id, drive_file_id, folder_id })` skriver raden.
    - Fakturans `number`, `status` och `is_credit_note` läses med ett `select` på `invoices`.
  - **`syncInvoices(api, google, folderId, deps?) → Promise<number>`**
    - Kör `saveInvoiceToDrive` för varje faktura från `missingInvoices`, en i taget, och svarar med antalet sparade.
    - Första felet kastas vidare. Det som redan är sparat ligger kvar.
  - **`backupJson(api, nowIso) → Promise<string>`**
    - Hämtar alla `BACKUP_TABLES` med `ORDER` (flyttas hit från settings.js) och svarar med `JSON.stringify(buildBackup(...), null, 2)`.
    - `settings.js` använder den också för nedladdningen.
  - **`saveBackupToDrive(api, google, folderId, today) → Promise<{ nowIso }>`**
    1. Kontrollera storleken: `backupJson` > 5 242 880 bytes (UTF-8) kastar `GoogleError('too_large')` utan uppladdning.
    2. `createFile` med `backupFileName(today)` och `application/json`.
    3. `api.upsert('company_settings', { last_backup_at: nowIso })`.

- [ ] **Step 1: Skriv de failande testerna i `tests/core/driveSave.test.js`.** Testerna använder påhittad `api` och `google` som spelar in anropen.
  - `missingInvoices: utkast och redan sparade räknas inte`: fakturorna 1, 2 och 3 (kreditfaktura) och ett utkast, där 2 är sparad. Svaret ska vara id:na för 1 och 3, i nummerordning.
  - `saveInvoiceToDrive: rätt namn och rad`:
    - `createFile` får namnen `'Faktura-7.pdf'` och `'Kreditfaktura-8.pdf'`;
    - `insert` får `{ invoice_id, drive_file_id: 'F1le_Id-0123456789', folder_id: 'Fold3r_Id-0123456789' }`.
  - `saveInvoiceToDrive: ingen rad när uppladdningen misslyckas`: `createFile` kastar `GoogleError('folder_missing')`. Felet kastas vidare och `insert` anropas inte.
  - `syncInvoices: stoppar vid första felet och behåller det sparade`: tre fakturor, där den andra ger ett fel. Felet kastas, `insert` har anropats exakt en gång och den tredje har inte laddats upp.
  - `saveBackupToDrive: för stor kopia laddas inte upp`: koden är `too_large`, `createFile` anropas inte och `upsert` anropas inte.
  - `saveBackupToDrive: sparar och sätter datumet`: filnamnet är `zbstn-sakerhetskopia-2026-12-10.json`, och `upsert` får `last_backup_at`.
  - `readDriveTargets: null när kolumnerna saknas`: `api.select` kastar.
- [ ] **Step 2: Kör testerna och se dem misslyckas.** `TZ=Europe/Stockholm node --test tests/core/driveSave.test.js` ska ge FAIL.
- [ ] **Step 3: Implementera `js/pdf/browser.js` och `js/driveSave.js`, och flytta in `renderPdf` och `backupJson`.** Ingen ändring i beteendet för nedladdning och PDF.
- [ ] **Step 4: Kör hela sviten.** `npm test` ska ge `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Spara i Drive: datamodulen` och trailern.

### Task 4: Inställningar – API-nyckel, välj mapp, säkerhetskopia i Drive

**Files:**
- Modify: `js/views/settings.js` (`driveCard`, `backupCard`, `render`)
- Test: `tests/ui/settings.test.js`

**Interfaces:**
- **Consumes:** `google.pickFolder` och `google.connect` (Task 2), samt `readDriveTargets`, `backupJson` och `saveBackupToDrive` (Task 3).
- **Kortet Google Drive** får under de befintliga länkfälten:
  - **Fältet "API-nyckel för mappväljaren"**, med knappen "Spara nyckeln".
    - Nyckeln sparas med `api.upsert('company_settings', { google_api_key })`.
    - Fel format ger "Det ser inte ut som en API-nyckel."
    - Statusen efter sparning är "API-nyckeln är sparad."
  - **Två rader, "Fakturamapp" och "Säkerhetskopiemapp".**
    - Varje rad visar namnet som en länk till `https://drive.google.com/drive/folders/<id>`, eller "Ingen mapp vald".
    - Knappen heter "Välj mapp", eller "Byt mapp" när en mapp redan är vald.
    - Klicket ansluter Drive först med `google.connect()` om Drive inte är anslutet, och kör sedan `pickFolder(apiKey)`.
    - Ett val sparar id och namn direkt med `upsert`, och statusen blir "Fakturamappen är vald." eller "Säkerhetskopiemappen är vald."
    - `null` (avbrutet) gör ingenting.
    - Ett `GoogleError` visas med `showError(card, err.message)`.
  - **När `readDriveTargets` svarar `null`** visas i stället för nyckel och mappar: "Kör supabase/04_drive_spara.sql i Supabase för att kunna spara i Drive."
- **Kortet Säkerhetskopia:**
  - Introtexten blir "Hela databasen sparas som en JSON-fil, i Drive eller på din dator."
  - Knappen "Spara i Drive" (primär) syns när säkerhetskopiemappen är vald, och "Ladda ned säkerhetskopia" blir då sekundär (`zb-btn--ghost`).
  - Utan vald mapp syns den befintliga knappen ensam, med texten "Välj en säkerhetskopiemapp under Google Drive för att spara kopian där."
  - "Spara i Drive":
    - kör `busy(button, …, 'Sparar…')`;
    - ansluter Drive först om det behövs;
    - visar "Säkerhetskopian är sparad i Drive." vid lyckad sparning;
    - uppdaterar texten "Senaste kopian" och skickar `BACKUP_DONE_EVENT` som nedladdningen.
  - Väljs mappen på samma sida visas knappen direkt, utan omladdning.

- [ ] **Step 1: Skriv de failande UI-testerna i `tests/ui/settings.test.js`.**
  - `drive: API-nyckeln sparas`: `upsert` får `google_api_key: 'AIzaTEST_fake-key_0123456789'`, och statustexten visas.
  - `drive: välj fakturamapp sparar id och namn`:
    - den påhittade väljaren svarar `{ id: 'Fold3r_Id-0123456789', name: 'Fakturor' }`;
    - `upsert` får `invoices_folder_id` och `invoices_folder_name: 'Fakturor'`;
    - länken "Fakturor" pekar på mappens adress.
  - `drive: avbruten väljare sparar inget`: `picker: null`, och ingen `upsert` görs.
  - `drive: utan nyckel visas Lägg in API-nyckeln först.`
  - `drive: utan 04 visas texten om 04_drive_spara.sql`: `company_settings` med de nya kolumnerna svarar 400.
  - `kopia: Spara i Drive laddar upp och sätter datumet`:
    - uppladdningens kropp innehåller `zbstn-sakerhetskopia-` och `"parents":["Bkup_Id-0123456789"]`;
    - `upsert` får `last_backup_at`;
    - "Säkerhetskopian är sparad i Drive." visas.
  - `kopia: borttagen mapp ger tydligt fel`: uppladdningen svarar 404, och "Mappen hittades inte i Drive. Välj mappen igen i Inställningar." visas.
  - `kopia: utan vald mapp finns bara nedladdningen`
- [ ] **Step 2: Kör testerna och se dem misslyckas.** `TZ=Europe/Stockholm node --test tests/ui/settings.test.js` ska ge FAIL. Kör den nya filen tre gånger när den väl går igenom.
- [ ] **Step 3: Implementera i `js/views/settings.js`.**
- [ ] **Step 4: Kör hela sviten.** `npm test` ska ge `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Spara i Drive: inställningar` och trailern.

### Task 5: Fakturor – spara vid utfärdande, synka, dokumentation

**Files:**
- Modify: `js/views/invoiceDetail.js` (`onIssue` och krediteringens `action`; `render` tar emot `google`)
- Modify: `js/views/invoices.js` (`render` tar emot `google`; synkraden)
- Modify: `docs/google-drive.md` och `README.md`
- Test: `tests/ui/invoices.test.js`

**Interfaces:**
- **Consumes:** `readDriveTargets`, `saveInvoiceToDrive`, `missingInvoices` och `syncInvoices` (Task 3).
- **Utfärdande:**
  - Efter att `ensurePdf` har lyckats sparas fakturan med `saveInvoiceToDrive`, men bara när `google.isConnected()` och `invoicesFolderId` är satt.
  - Vid fel visas `'Fakturan är utfärdad, men den kunde inte sparas i Drive. Använd Synka till Drive på Fakturor.'` på samma plats som `PDF_FAILED`.
  - När PDF:en misslyckas görs inget försök mot Drive.
- **Kreditering:**
  - Samma flöde för kreditfakturan.
  - Texten vid fel är `'Kreditfakturan är utfärdad, men den kunde inte sparas i Drive. Använd Synka till Drive på Fakturor.'`, och den visas via `pendingNotice`.
- **Synkraden på Fakturor:**
  - **Placering:** mellan filtren och tabellen, `section.zb-invoices__drive`.
  - **När den syns:** bara när `invoicesFolderId` är satt och `missingInvoices` ger N > 0.
  - **Text:** `1 faktura finns inte i Drive` eller `N fakturor finns inte i Drive`.
  - **Knappen "Synka till Drive":**
    - kör `busy(…, 'Synkar…')` och ansluter Drive först om det behövs;
    - vid lyckad synk blir texten `Alla fakturor finns i Drive.` (`role="status"`);
    - vid fel visas `showError` med `err.message`, och raden räknas om med `missingInvoices`.
  - **Om `readDriveTargets` eller `missingInvoices` kastar eller svarar null** syns ingen rad, och resten av sidan ritas som förut.
  - Synkraden hämtas efter att tabellen har ritats, så att listan inte väntar på den.
- **Dokumentation:**
  - `docs/google-drive.md` får avsnittet "Spara fakturor och säkerhetskopior i Drive" med ägarens fem steg från spec:en, ordagrant i sak.
  - Avsnittet säger vad `drive.file` betyder: appen kan bara skapa filer i mappar som ägaren väljer, och ändrar eller raderar aldrig något.
  - Avsnittet säger också att en faktura som har lagts dit för hand blir dubbel.
  - `README.md` nämner `supabase/04_drive_spara.sql` där 03 nämns.

- [ ] **Step 1: Skriv de failande UI-testerna i `tests/ui/invoices.test.js`.**
  - `utfärda: sparas i Drive när mappen är vald`:
    - Drive-token läggs in med `addInitScript`;
    - uppladdningen får `"name":"Faktura-1.pdf"`;
    - POST till `invoice_drive_files` sker;
    - inget felmeddelande visas.
  - `utfärda: Drive-fel stoppar inte utfärdandet`:
    - uppladdningen svarar 403 med `insufficientPermissions`;
    - fakturan visas som utfärdad;
    - Drive-meddelandet visas.
  - `utfärda: utan Drive-anslutning görs inget försök`: inga anrop till `/upload/drive/v3/files`.
  - `fakturor: synkraden visar antal och synkar`:
    - två fakturor saknas, och texten "2 fakturor finns inte i Drive" visas;
    - efter klick har två uppladdningar och två POST:ar gjorts;
    - "Alla fakturor finns i Drive." visas;
    - knappen är spärrad (`disabled`) medan synken pågår.
  - `fakturor: synk som stoppar halvvägs`:
    - den andra uppladdningen svarar 404;
    - felet "Mappen hittades inte i Drive…" visas;
    - raden visar "1 faktura finns inte i Drive" när `missingInvoices` räknats om mot ett svar där den första nu finns.
  - `fakturor: utan 04 ritas listan som vanligt`: `invoice_drive_files` svarar 404, tabellen visas och ingen `.zb-invoices__drive` finns.
- [ ] **Step 2: Kör testerna och se dem misslyckas.** `TZ=Europe/Stockholm node --test tests/ui/invoices.test.js` ska ge FAIL.
- [ ] **Step 3: Implementera i vyerna och skriv dokumentationen.**
- [ ] **Step 4: Kör allt.**
  - `tests/ui/invoices.test.js` ska gå igenom tre gånger i rad.
  - `npm test` ska ge `# fail 0`.
  - `npm run test:db` ska ge `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Spara i Drive: fakturor och dokumentation` och trailern.
