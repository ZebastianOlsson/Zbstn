# Kostnader från Drive – implementationsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Appen läser fliken Kostnader och kvittomappen direkt från ägarens Google Drive. Den visar dem på en ny sida Kostnader, och Översikt får korten Kostnader i år och Resultat i år och ett diagram med intäkter och kostnader per månad.

**Architecture:**
- Ren logik i `js/core/expenses.js` (arkets rader, moms, flaggor, kvittomatchning, summor) och `js/core/result.js` (intäkt, kostnad och resultat per månad och år). `countsAsRevenue` läggs i `js/core/invoice.js`.
- `js/google.js` sköter Googles inloggning (Google Identity Services, token i `sessionStorage`) och de två läsande anropen mot Sheets och Drive. Det ges till vyerna som `ctx.google`, bredvid `ctx.api`.
- `js/expenseData.js` hämtar inställningarna, arket och mappen och kör kärnan. Både Kostnader och Översikt använder det.
- Arkets och mappens id sparas i `company_settings` via `supabase/03_drive.sql`. Klient-id:t ligger i `config.js`.

**Tech Stack:** ES-moduler utan byggsteg, `node --test`, Playwright mot påhittad Supabase och påhittad Google, Postgres 16 för databastester.

**Spec:** docs/superpowers/specs/2026-12-05-kostnader-fran-drive-design.md (bygger på 2026-12-03-zbstn-webb-design.md och 2026-12-04-dashboard-design.md)

## Global Constraints

- Pengar räknas som öre (heltal) och tid som minuter. Avrundning sker med `divRound` från `js/core/math.js`.
- Formatering sker bara via `formatKronor`, `formatHours` och ÅÅÅÅ-MM-DD. Inga `toLocaleString`, `Intl` eller `toFixed`.
- All UI följer BRAND.md. Den enda nya färgen är `#7B52A8` (Kostnader), som token `--zb-chart-costs`. Intäkter använder `#1E7F55`, och den som token `--zb-chart-revenue` som pekar på samma värde som `--zb-chart-billed`.
- Repot är publikt. Bara påhittade data i kod, tester och dokument ("Leverantör AB", "Exempelbutiken", "kvitto-skrivbord.pdf"). Inga riktiga id:n för ark, mappar eller filer, och inget riktigt klient-id i tester.
- Appen läser bara från Google. Behörigheterna är exakt `https://www.googleapis.com/auth/spreadsheets.readonly` och `https://www.googleapis.com/auth/drive.metadata.readonly`.
- Googles åtkomsttoken sparas bara i `sessionStorage`, aldrig i `localStorage`, databasen eller loggar.
- Varje siffra som visas har en länk till sina rader. Inget diagram har två y-axlar, och färg bär aldrig betydelse ensam.
- Är Drive inte ansluten eller inte inställd visas aldrig ett resultat. Korten och diagrammet visar i stället rutan "Anslut Drive för att se kostnader och resultat".
- Fliken heter `Kostnader`. Obligatoriska rubriker är `Datum`, `Leverantör`, `Belopp inkl. moms` och `Momssats`. Valfria rubriker är `Moms`, `Kategori`, `Kvitto` och `Anteckning`.

## Review Focus

1. Celler som Sheets ger i olika form: datum som datumtal eller som text, belopp med decimaler (19,99 kr), momssats som 25, 0,25 eller "25 %", och Moms tom eller 0.
2. Rader som tyst faller bort: en felrad ska synas i Att rätta och räknas i "N rader behöver rättas", och får aldrig ingå i en summa.
3. Token som går ut medan sidan är öppen (401 från Google): appen visar "Anslut Drive igen." och inte ett tekniskt fel, och tidigare data visas inte som aktuell.
4. Kvittomatchning: samma namn i Kvitton och Fixade, skiftläge och filändelse, och en Drive-länk i cellen i stället för ett namn.
5. Resultat när en månad bara har en kreditfaktura (negativ intäkt): stapeln går under nollinjen och resultatet stämmer med Fakturor-listans summa.

---

### Task 1: Kärnan – arkets rader, kvitton och resultat

**Files:**
- Create: `js/core/expenses.js`, `js/core/result.js`, `tests/core/expenses.test.js`, `tests/core/result.test.js`
- Modify: `js/core/invoice.js` (`countsAsRevenue`), `tests/core/invoice.test.js`

**Interfaces:**
- Consumes: `divRound` (math.js), `parseIsoDate` och `addDays` (format.js).
- Produces:
  - **`REQUIRED_HEADERS`** = `['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats']`, **`NO_CATEGORY`** = `'Utan kategori'`.
  - **`EXPENSE_FLAG`** med koderna nedan, och **`FLAG_TEXT[code]`** = `{ severity: 'error'|'warning', label, message }`:

    | Kod | Allvar | Etikett | Meddelande |
    |---|---|---|---|
    | `invalid_date` | error | Datum saknas | Datum saknas eller är ogiltigt. |
    | `invalid_amount` | error | Belopp saknas | Belopp saknas, är inte ett tal eller är 0. |
    | `invalid_vat_rate` | error | Fel momssats | Momssatsen ska vara 25, 12, 6 eller 0. |
    | `vat_too_large` | error | Fel moms | Momsen är större än beloppet eller har fel tecken. |
    | `no_receipt` | warning | Kvitto saknas | Kolumnen Kvitto är tom. |
    | `receipt_not_found` | warning | Kvittot hittas inte | Det finns ingen fil med det namnet eller den länken i kvittomappen. |
    | `receipt_ambiguous` | warning | Flera kvitton | Flera filer i kvittomappen har det namnet. |
    | `vat_differs` | warning | Kontrollera moms | Momsen skiljer sig mer än 1 kr från den föreslagna. |
    | `future_date` | warning | Framtida datum | Datumet ligger efter idag. |

  - **`DriveFile`** = `{ id, name, mimeType, folderPath, webViewLink }`. `folderPath` är `''` för kvittomappen själv och till exempel `'Fixade'` eller `'Fixade/2026'` för undermappar.
  - **`ExpenseRow`** = `{ rowNumber, date, supplier, amountInclOre, vatRate, vatOre, vatGiven, exVatOre, category, receipt, note, flags: string[], receiptFile: DriveFile|null, receiptMatches: DriveFile[] }`.
    - `rowNumber` är radens nummer i arket, där rubrikraden är 1.
    - Värden som inte går att tolka är `null`.
    - `category` är `NO_CATEGORY` när cellen är tom.
  - **`parseExpenseSheet(values) → { rows: ExpenseRow[], missingHeaders: string[] }`**.
    - `values` är `values` ur Sheets `values.get` med `valueRenderOption=UNFORMATTED_VALUE` och `dateTimeRenderOption=SERIAL_NUMBER`, eller `[]`.
    - Rubrikerna matchas trimmade och oavsett skiftläge. `missingHeaders` listar de saknade obligatoriska rubrikerna i ordningen ovan, och då är `rows` tom.
    - Hela rader där Datum, Leverantör och Belopp är tomma hoppas över.
  - **`kronorToOre(value) → number|null`**: ett ändligt tal i kronor görs om via sin decimaltext (`String(value)`) och heltalsaritmetik. Fler än två decimaler avrundas bort från noll vid exakt halva, och exponentform (`1e-7`) ger `null`. Inget `Math.round` på flyttal. En sträng tolkas med `parseKronor`, och ett minustecken först godtas. Allt annat blir `null`.
  - **`parseVatRate(value) → 25|12|6|0|null`**: talen 25, 12, 6 och 0, talen 0.25, 0.12 och 0.06, och strängar som "25", "25 %" och "25%".
  - **`suggestedVatOre(amountInclOre, vatRate)`** = `divRound(amountInclOre * vatRate, 100 + vatRate)`.
  - **`checkExpenses(rows, files, today) → { rows: ExpenseRow[], unmatchedReceipts: DriveFile[] }`**.
    - Lägger till kvitto- och datumflaggor, `receiptFile` och `receiptMatches`.
    - `files` innehåller bara uppladdade filer, inte mappar eller Google-dokument.
    - En matchning gäller filnamnet trimmat och oavsett skiftläge, med eller utan filändelse, eller en Drive-länk eller ett id som `parseDriveId` ger.
    - Finns flera träffar vinner den första sorterad på `folderPath + '/' + name`.
    - `unmatchedReceipts` är filerna som ingen rad pekar på, sorterade på samma sätt.
  - **`isCounted(row)`**: sant om raden saknar fel (`severity: 'error'`).
  - **`inPeriod(row, { month?: 'ÅÅÅÅ-MM', year?: 'ÅÅÅÅ', category?: string })`** och **`expenseTotals(rows, filter) → { inclOre, vatOre, exOre, count }`**, räknat över de rader som räknas.
  - **`byCategory(rows, filter) → [{ category, exOre, count }]`**, sorterat på kategorinamn med `NO_CATEGORY` sist.
  - **`parseDriveId(text) → string|null`**.
    - Godtar `/spreadsheets/d/<id>`, `/drive/folders/<id>`, `/file/d/<id>` och `?id=<id>` (också med `/u/0/`).
    - Godtar också ett naket id, `[A-Za-z0-9_-]{10,200}`.
  - **`countsAsRevenue(inv, period)`** i invoice.js. Sant när `inv.status !== 'draft'` och `inv.invoice_date` börjar med `period` (`'ÅÅÅÅ'` eller `'ÅÅÅÅ-MM'`). Kreditfakturor och krediterade original ingår båda.
  - **`resultByMonth(invoices, rows, today) → [{ month, revenueOre, costOre, resultOre }]`** i result.js, från januari till och med innevarande månad.
  - **`resultCards(invoices, rows, today) → { revenueYearOre, costYearOre, resultYearOre, errorCount }`** i result.js.
    - Kostnaden gäller hela året, framtida datum inklusive.
    - `errorCount` räknar alla rader med fel, oavsett datum.

- [ ] **Step 1: Skriv failande tester.**

```js
// tests/core/expenses.test.js
test('rubriker i valfri ordning och skiftläge; extra kolumner ignoreras', ...)
test('saknade obligatoriska rubriker listas och ger inga rader', ...)      // ['Momssats'] när den saknas
test('datumtal 46361 blir 2026-12-05; texten 2026-12-05 godtas; 2026-13-01 ger invalid_date', ...)
test('belopp 19.99 blir 1999 öre; "1 234,50" blir 123450; 0 och tomt ger invalid_amount', ...)
test('momssats 25, 0.25, "25 %" och "25%" blir 25; 13 ger invalid_vat_rate', ...)
test('tom moms ger föreslagen: 1250 kr à 25 % → 250 kr; 99,99 kr à 6 % → 5,66 kr', ...)
  // suggestedVatOre(9999, 6) === 566 ; vatGiven false
test('ifylld moms 0 vid 25 % godtas men ger vat_differs', ...)
test('moms större än beloppet eller med annat tecken ger vat_too_large', ...)
test('negativt belopp (återbetalning) räknas med negativ moms', ...)        // -500 kr à 25 % → moms -100 kr
test('helt tom rad hoppas över men radnumren följer arket', ...)
test('tom kategori blir Utan kategori', ...)
test('kvitto matchas på namn oavsett skiftläge, med eller utan ändelse, och på Drive-länk', ...)
test('samma namn i Kvitton och Fixade ger receipt_ambiguous, och filen i roten vinner', ...)
  // '' + '/kvitto.pdf' sorteras före 'Fixade/kvitto.pdf'
test('tom kvittocell ger no_receipt; okänt namn ger receipt_not_found', ...)
test('filer som ingen rad pekar på blir unmatchedReceipts', ...)
test('framtida datum ger future_date men räknas', ...)
test('expenseTotals och byCategory räknar bara rader utan fel', ...)
test('parseDriveId känner igen ark-, mapp- och fillänkar och nakna id', ...)
  // 'https://docs.google.com/spreadsheets/d/AbC_123-xyzAbC_123-xyz/edit#gid=0' → 'AbC_123-xyzAbC_123-xyz'
  // 'https://drive.google.com/drive/u/0/folders/Fold3r_Id-0123456789' → 'Fold3r_Id-0123456789'
  // 'hej' → null

// tests/core/result.test.js
test('intäkt per månad räknar utfärdade, betalda och kreditfakturor på fakturadatum, inte utkast', ...)
test('en månad med bara kreditfaktura ger negativ intäkt och negativt resultat', ...)
test('resultCards: resultat = intäkter − kostnader i år; errorCount räknar felrader', ...)
test('januari ger en månad; december ger tolv', ...)

// tests/core/invoice.test.js
test('countsAsRevenue: år och månad, utkast ingår aldrig', ...)
```

- [ ] **Step 2:** Kör `npm run test:core`. Expected: FAIL (modulerna saknas).
- [ ] **Step 3:** Implementera funktionerna ovan. Datumtal räknas om som `addDays('1899-12-30', Math.floor(n))`. Inga beroenden utanför `js/core/`.
- [ ] **Step 4:** Kör `npm run test:core`. Expected: PASS.
- [ ] **Step 5:** Commit `"Kostnader: tolkning av arket, kvitton och resultat"`.

---

### Task 2: Drive-anslutning, inställningar och databas

**Files:**
- Create: `js/google.js`, `supabase/03_drive.sql`, `tests/db/drive.test.js`, `tests/ui/google.js` (påhittad Google för UI-testerna), `docs/google-drive.md`
- Modify: `config.js` (`googleClientId: ""` med kommentar), `tests/ui/harness.js` (klient-id i testkonfigurationen och fångst av Googles adresser), `js/app.js` (`ctx.google`), `js/views/settings.js` (avsnittet Google Drive), `tests/ui/settings.test.js`, `README.md` (steg 03 och länk till guiden)

**Interfaces:**
- Consumes: `parseDriveId` (Task 1), `api.select`/`api.upsert` för `company_settings`.
- Produces:
  - **`supabase/03_drive.sql`** är idempotent och körs efter 01 och 02.
    - `alter table public.company_settings add column if not exists google_sheet_id text, add column if not exists receipts_folder_id text`.
    - Check-regel för båda: `null` eller `~ '^[A-Za-z0-9_-]{10,200}$'`.
    - `grant insert, update` på de två kolumnerna till `authenticated`, och ingenting till `anon`.
  - **`createGoogle({ clientId, storage = sessionStorage, fetch = globalThis.fetch, now = Date.now, loadGis })`** i `js/google.js` ger:
    - **`isConfigured()`**: `clientId` är inte tomt.
    - **`isConnected()`**: det finns en token som går ut mer än 60 s efter `now()`.
    - **`connect()`**: ska anropas från ett klick.
      - Laddar `https://accounts.google.com/gsi/client` en gång och kör `google.accounts.oauth2.initTokenClient({ client_id, scope, callback })` och `requestAccessToken()`.
      - Sparar `{ accessToken, expiresAt }` under nyckeln `zb.google`.
      - Avbrott eller nekat godkännande ger `GoogleError('denied')`.
    - **`disconnect()`**: tar bort token och anropar `google.accounts.oauth2.revoke` om den är laddad.
    - **`readSheet(sheetId, tab) → any[][]`**: hämtar `GET https://sheets.googleapis.com/v4/spreadsheets/<id>/values/<'tab'!A:Z kodad>?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER` och svarar med `values ?? []`.
    - **`listFolderTree(folderId) → DriveFile[]`**:
      - Anropar `GET https://www.googleapis.com/drive/v3/files` med `q='<id>' in parents and trashed=false`, `fields=nextPageToken,files(id,name,mimeType,webViewLink)` och `pageSize=1000`, och följer `pageToken`.
      - Går ned i mappar (`application/vnd.google-apps.folder`) högst 5 nivåer.
      - Svarar bara med filer vars `mimeType` inte börjar med `application/vnd.google-apps.`.
  - **`GoogleError`** har `code` och en svensk `message`:
    - `not_connected`: "Anslut Drive för att se kostnader."
    - `expired` (401, token tas bort): "Anslut Drive igen."
    - `denied` (403 eller nekat godkännande): "Google nekade åtkomst. Anslut Drive igen och godkänn läsning."
    - `not_found` (404): "Arket eller mappen hittades inte. Kontrollera länkarna i Inställningar."
    - `missing_tab` (400 med "Unable to parse range"): "Fliken Kostnader finns inte i arket."
    - `unreachable` (nätverksfel eller 5xx): "Det gick inte att nå Google Drive."
  - **`ctx.google`**: en instans skapad i `app.js` från `window.ZB_CONFIG.googleClientId`.
  - **Inställningar, avsnittet "Google Drive":**
    - Fälten "Länk till kalkylarket" och "Länk till kvittomappen" och knappen "Spara".
    - En länk som inte går att tolka ger "Det ser inte ut som en länk till Google Drive.".
    - Statusraden visar "Drive är ansluten" med knappen "Koppla från", eller knappen "Anslut Drive".
    - Är `googleClientId` tomt visas "Google-inloggningen är inte inställd än. Se guiden." med länk till guiden i repot.
  - **`docs/google-drive.md`**: guiden för engångsinställningen hos Google, på svenska, med stegen ur specen (projekt, de två API:erna, samtyckesskärm External/Testing med ägaren som testanvändare, klient-id Web med källan `https://zebastianolsson.github.io`, varningen om overifierad app) och var klient-id:t klistras in (`config.js`).

- [ ] **Step 1: Skriv failande tester.**

```js
// tests/db/drive.test.js
test('03_drive: kolumnerna finns och ägaren kan spara id', ...)
test('03_drive: id med otillåtna tecken nekas', ...)                    // 'a/b c' → check violation
test('03_drive: en annan användare ser inte ägarens id', ...)
test('03_drive: kan köras två gånger', ...)

// tests/ui/settings.test.js
test('inställningar: Drive-länkar sparas som id', ...)
  // upsert till company_settings med { google_sheet_id: 'AbC_123-xyzAbC_123-xyz', receipts_folder_id: 'Fold3r_Id-0123456789' }
test('inställningar: ogiltig länk ger meddelande och sparar inget', ...)
test('inställningar: Anslut Drive sparar token i sessionStorage och visar Drive är ansluten', ...)
  // påhittad gsi/client svarar med access_token 'test-google-token', expires_in 3600; localStorage innehåller inte token
test('inställningar: Koppla från tar bort token', ...)
test('inställningar: utan klient-id visas att Google-inloggningen inte är inställd', ...)

// tests/ui/google.test.js (createGoogle i webbläsaren eller med injicerad fetch i node)
test('readSheet skickar Bearer-token och rätt parametrar', ...)
test('401 ger expired och tar bort token; 403 denied; 404 not_found; 400 Unable to parse range ger missing_tab; nätverksfel unreachable', ...)
test('listFolderTree följer pageToken, går in i undermappar och utesluter mappar och Google-dokument', ...)
  // folderPath 'Fixade' för filer i undermappen Fixade
```

- [ ] **Step 2:** Kör `npm test` och `npm run test:db`. Expected: FAIL.
- [ ] **Step 3:** Implementera. Google-skriptet laddas via `loadGis` så att UI-testerna kan ersätta det. Den påhittade Google i `tests/ui/google.js` svarar på `accounts.google.com/gsi/client`, `sheets.googleapis.com` och `www.googleapis.com/drive/v3/files` via harnessens `page.route` och registrerar varje anrop.
- [ ] **Step 4:** Kör `npm test` och `npm run test:db`. Expected: PASS.
- [ ] **Step 5:** Commit `"Drive: anslutning och inställningar"`.

---

### Task 3: Sidan Kostnader

**Files:**
- Create: `js/expenseData.js`, `js/views/expenses.js`, `tests/ui/expenses.test.js`
- Modify: `js/app.js` (route `/kostnader` och menylänken "Kostnader" efter Fakturor), `css/app.css`

**Interfaces:**
- Consumes: Task 1 (`parseExpenseSheet`, `checkExpenses`, `expenseTotals`, `byCategory`, `inPeriod`, `FLAG_TEXT`, `isCounted`), Task 2 (`ctx.google`, `GoogleError`, kolumnerna i `company_settings`).
- Produces:
  - **`loadExpenses(api, google, today) → ExpenseLoad`**, där `ExpenseLoad` är:
    - `{ status: 'ok', rows, unmatchedReceipts }`
    - `{ status: 'not_configured', missing: ('sheet'|'folder')[] }`
    - `{ status: 'not_connected' }`
    - `{ status: 'missing_headers', missingHeaders }`
    - `{ status: 'error', error: GoogleError }`
    - Arket och mappen läses parallellt. Fliken heter exakt `Kostnader`.
  - **`#/kostnader`** med parametrarna `m=ÅÅÅÅ-MM` (förval innevarande månad), `ar=ÅÅÅÅ` (tar över `m`) och `kategori=<namn>`. Sidan visar, uppifrån:
    1. Rubriken "Kostnader", periodväljaren (månad eller helt år) och knappen "Läs om från Drive".
    2. **Att rätta**, bara när den inte är tom: rad i arket ("Rad 7"), leverantör och etikett för varje flagga, med meddelandet som `title`. Den har id `att-ratta`.
    3. **Summering:** "Inkl. moms", "Moms" och "Exkl. moms" med `formatKronor`, och "N kostnader".
    4. **Per kategori:** kategori, exkl. moms och en länk till samma period med `kategori`.
    5. **Tabellen:** Datum, Leverantör, Kategori, Inkl. moms, Moms, Exkl. moms, Kvitto och Rad.
       - Kvittot visas som en länk till `webViewLink` med `target="_blank"` och `rel="noopener"`, och mappen inom parentes när `folderPath` inte är tom.
       - Rader med fel visas överstrukna med etiketten och räknas inte.
       - Raderna sorteras på datum, senaste först.
    6. **Kvitton utan rad:** namn, mapp och länk.
  - **Tomma lägen:**
    - `not_configured` ger "Välj kalkylarket och kvittomappen i Inställningar." med länk.
    - `not_connected` ger "Anslut Drive för att se kostnader." och knappen "Anslut Drive" (`google.connect()`, sedan omladdning).
    - `missing_headers` ger "Fliken Kostnader saknar rubrikerna: Momssats." med de saknade rubrikerna.
    - `error` ger felets `message` och knappen "Försök igen". För `expired` och `denied` blir knappen "Anslut Drive".
    - Ingen rad i perioden ger "Inga kostnader i <period>.".
  - Under 600 px visas tabellerna som kort, med samma mönster (`data-label`) som Per kund på Översikt.

- [ ] **Step 1: Skriv failande UI-tester mot påhittad Google och Supabase (bara påhittade data).**

```js
test('kostnader: månadens rader, summering och kategorier stämmer med arket', ...)
  // tre rader i december: 1 250,00 kr à 25 % (Programvara), 99,99 kr à 6 % (Övrigt), 400,00 kr à 0 % utan kategori
  // → Exkl. moms 1 000,00 + 94,33 + 400,00 = 1 494,33 kr
test('kostnader: kvittolänk öppnar Drive i ny flik och visar mappen Fixade', ...)
test('kostnader: Att rätta listar felrad med radnummer och den ingår inte i summan', ...)
test('kostnader: Kvitton utan rad listar filer som ingen rad pekar på', ...)
test('kostnader: ar=2026 visar hela året och kategori=Programvara filtrerar', ...)
test('kostnader: utan inställda länkar hänvisas till Inställningar', ...)
test('kostnader: utan anslutning visas Anslut Drive, och efter anslutning visas raderna', ...)
test('kostnader: 401 från Google visar Anslut Drive igen och inga gamla rader', ...)
test('kostnader: saknad rubrik Momssats namnges', ...)
test('kostnader: Läs om från Drive hämtar arket igen', ...)                  // två anrop till sheets.googleapis.com
test('kostnader: 390 px utan horisontell rullning', ...)
```

- [ ] **Step 2:** Kör `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implementera.
- [ ] **Step 4:** Kör `npm test`. Expected: PASS. Ta skärmbilder i 1280 px och 390 px med påhittade data.
- [ ] **Step 5:** Commit `"Kostnader: sidan"`.

---

### Task 4: Resultat på Översikt och intäktsfilter på Fakturor

**Files:**
- Modify:
  - `js/views/dashboard.js`, `js/views/charts.js`
  - `js/views/invoices.js`, `js/invoiceData.js` (`filterInvoices` får `revenuePeriod`)
  - `css/tokens.css` (`--zb-chart-costs: #7B52A8`, `--zb-chart-revenue: var(--zb-chart-billed)`), `BRAND.md` ("Diagramfärger": Intäkter och Kostnader)
  - `README.md` (Översikt och Kostnader)
- Test: `tests/ui/dashboard.test.js`, `tests/ui/invoices.test.js`, `tests/core/invoiceData.test.js`

**Interfaces:**
- Consumes: `resultByMonth`, `resultCards` och `countsAsRevenue` (Task 1), `loadExpenses` (Task 3), `ctx.google` (Task 2).
- Produces:
  - **`filterInvoices(rows, { ..., revenuePeriod })`**: när `revenuePeriod` är satt (`'ÅÅÅÅ'` eller `'ÅÅÅÅ-MM'`) returneras exakt raderna där `countsAsRevenue` är sant, och status och kund ignoreras. Det är samma beteende som `paidYear`.
  - **Fakturor** läser `fakturaar=ÅÅÅÅ` och `fakturamanad=ÅÅÅÅ-MM`, där `fakturamanad` vinner.
    - Listan visar summeringsraden "Intäkt exkl. moms 2026: <summa>", eller "Intäkt exkl. moms december 2026: <summa>", som summan av `amount_ex_vat_ore`.
    - Den visar också länken "Visa alla fakturor".
    - Ändras status eller kund släpps filtret, som för `betald`.
  - **`barChart`** får `layout: 'stacked'|'grouped'` (standard `'stacked'`) och stöd för negativa värden.
    - Med `'grouped'` står seriernas staplar bredvid varandra inom varje kategori, och varje segment kan ha egen `href` och `ariaLabel`.
    - Med negativa värden får skalan en nollinje, och staplarna går nedåt från den med rundad botten.
    - `bar.note` är en direktetikett över gruppen.
    - Tabellvyn får en kolumn per serie plus kolumnen "Resultat", från `bar.noteValue`.
    - Befintliga diagram ändras inte, vilket deras tester visar.
  - **Översikt, rad 3** (efter de befintliga korten):
    - **Kostnader i år:** summa exkl. moms, med länk till `#/kostnader?ar=ÅÅÅÅ`. Har `errorCount > 0` visas också "N rader behöver rättas", med länk till `#/kostnader?ar=ÅÅÅÅ&visa=att-ratta`. Kostnader läser `visa=att-ratta` och flyttar fokus till avsnittet Att rätta.
    - **Resultat i år:** `resultYearOre`, och under det "Intäkter X · Kostnader Y". Intäkterna länkar till `#/fakturor?fakturaar=ÅÅÅÅ` och kostnaderna till `#/kostnader?ar=ÅÅÅÅ`.
  - **Diagram 3**, "Intäkter och kostnader per månad i år":
    - Grupperade staplar med serierna `revenue` ("Intäkter", `--zb-chart-revenue`) och `costs` ("Kostnader", `--zb-chart-costs`).
    - Etiketten över varje månad är "Resultat <belopp>".
    - Intäktsstapeln länkar till `#/fakturor?fakturamanad=ÅÅÅÅ-MM` och kostnadsstapeln till `#/kostnader?m=ÅÅÅÅ-MM`.
  - **Drive läses efter att databasens del ritats.** Medan det pågår visar raden "Läser kostnader från Drive…".
    - Vid `not_connected` eller `not_configured` visar rad 3 och diagram 3 en ruta med "Anslut Drive för att se kostnader och resultat" och knappen "Anslut Drive", eller en länk till Inställningar.
    - Vid `error` och `missing_headers` visas meddelandet i rutan.
    - Inget resultatbelopp visas i något av de lägena.

- [ ] **Step 1: Skriv failande tester.**

```js
// tests/core/invoiceData.test.js
test('filterInvoices revenuePeriod: år och månad, utkast utesluts, kreditfakturor ingår, status och kund ignoreras', ...)

// tests/ui/invoices.test.js
test('fakturor: fakturamanad=2026-11 visar intäktens rader och summan exkl. moms', ...)
test('fakturor: ändrad status släpper intäktsfiltret', ...)

// tests/ui/dashboard.test.js
test('översikt: Kostnader i år och Resultat i år stämmer med Kostnader- och Fakturor-sidornas summor', ...)
  // klicka Intäkter → summeringsraden på Fakturor = X; klicka Kostnader → Exkl. moms på Kostnader = Y; Resultat = X − Y
test('översikt: diagram 3 har en grupp per månad, länkar per stapel och Resultat som etikett', ...)
test('översikt: månad med bara kreditfaktura ger stapel under nollinjen och negativt resultat', ...)
test('översikt: utan Drive visas Anslut Drive och inget resultatbelopp, resten av sidan fungerar', ...)
test('översikt: felrader visar N rader behöver rättas med länk till Att rätta', ...)
test('översikt: befintliga diagram är oförändrade (stapelantal och etiketter)', ...)
```

- [ ] **Step 2:** Kör `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implementera.
- [ ] **Step 4:** Kör `npm test` och `npm run test:db`. Expected: PASS. Ta skärmbilder av Översikt i 1280 px och 390 px, ansluten och inte ansluten.
- [ ] **Step 5:** Commit `"Översikt: kostnader och resultat"`.
