# Dagbok från Drive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sidan Import hämtar fliken Dagbok direkt från Drive och visar bara de dagar som är nya, och Översikt visar raden "N nya dagar i dagboken – Importera".

**Architecture:** Kärnan arbetar på arkets råvärden. Den gör cellerna till text, tolkar dem med samma kod som inklistrade arkrader och delar upp dagarna i nya, redan i appen och skiljer sig. Ett datalager läser arket och appens tid. Import-vyn matar sin befintliga förhandsgranskning med de nya dagarna, och Översikt läser samma underlag i bakgrunden.

**Tech Stack:** Rena ES-moduler utan byggsteg, Supabase via `js/api.js`, Google Sheets via `js/google.js`, `node --test` med TZ=Europe/Stockholm och Playwright med `tests/ui/harness.js` och `tests/ui/google.js`.

**Spec:** docs/superpowers/specs/2026-12-05-dagbok-fran-drive-design.md

## Global Constraints

- Tid räknas som minuter (heltal). Formatering sker bara via `formatHours` och ÅÅÅÅ-MM-DD. Inga `toLocaleString`, `Intl` eller `toFixed`, och ingen `Math.round` på timmar.
- All UI följer BRAND.md. Inga nya färger.
- Repot är publikt. Bara påhittade data i kod, tester och dokument ("Exempelkunden AB", "Kund B"). Inga riktiga kundnamn, timmar eller id:n för ark.
- Appen läser bara från Google, med samma två behörigheter som i dag. Den skriver aldrig i arket.
- Fliken heter `Dagbok`. Obligatoriska rubriker är `Datum`, `Kund` och `Timmar`. Valfria rubriker är `Anteckningar` och `Status`. Övriga kolumner ignoreras.
- Ett datum i arket kommer som serienummer, och `addDays('1899-12-30', Math.floor(n))` ger ÅÅÅÅ-MM-DD. Timmar kommer som tal, till exempel `4` eller `7.5`.
- En dag finns redan i appen när appen har tid samma datum för en kund med samma namn. Namnen jämförs med `trim().toLowerCase()`. Kundens alla projekt räknas.
- Ingen rad i arket får falla bort tyst. Rader utan giltigt datum eller med ogiltiga timmar räknas som nya.
- Inget importeras automatiskt. Det gäller också länken från Översikt: den hämtar, men importerar inte.

## Review Focus

1. **Samma dag på två rader i arket.** Rader med samma datum och kund läggs ihop innan de jämförs med appen. Om arket har 4 + 4 och appen har 8 skiljer sig dagen inte. Test i Task 1.
2. **Kundnamn med andra stora och små bokstäver eller blanksteg runt namnet.** " exempelkunden ab " räknas som samma kund som "Exempelkunden AB". Dagen räknas som redan i appen och importeras inte en gång till. Test i Task 1.
3. **Ogiltiga timmar på en dag som redan finns i appen.** Dagen hamnar under Skiljer sig med "ogiltiga timmar". Den försvinner inte. Test i Task 1.
4. **Klistra in efter Hämta, och Hämta efter klistra in.** Den senaste åtgärden gäller. Meddelandet "Texten har ändrats" får inte visas felaktigt efter en hämtning. Test i Task 2.
5. **Token som går ut mitt i en session (401) på Översikt.** Raden "nya dagar" visas inte. Ingen gammal siffra blir kvar och inget fel kastas ohanterat. Test i Task 3.

---

### Task 1: Kärnan – arkets värden och jämförelsen med appen

**Files:**
- Modify: `js/core/sheetPaste.js`
- Create: `js/core/diaryDrive.js`
- Test: `tests/core/sheetPaste.test.js`, `tests/core/diaryDrive.test.js`

**Interfaces:**
- Produces:
  - `parseSheetRows(rows: string[][]) → {sections, sheet: true, missingStatus}` i sheetPaste.js. Det är dagens kropp i `parseSheetPaste`, och `parseSheetPaste(text)` blir `parseSheetRows(parseTsv(text))`.
  - `parseSheetValues(values: unknown[][]) → {sections, sheet: true, missingStatus, missingHeaders: string[]}` i sheetPaste.js.
  - `DIARY_REQUIRED_HEADERS = ['Datum', 'Kund', 'Timmar']`.
  - `compareDiary(parsed, appDays: {date: string, customerName: string, minutes: number}[]) → {parsed, newCount, existingCount, differs}` i diaryDrive.js.
    - `differs` har formen `{date, customerName, appMinutes: number, sheetMinutes: number|null}[]` och sorteras på datum och sedan kundnamn.
    - `parsed` innehåller bara de nya dagarna. Sektioner utan dagar tas bort, och `sheet` och `missingStatus` behålls.

- [ ] **Step 1: Skriv de failande testerna**
  - `parseSheetRows` ger samma resultat som `parseSheetPaste` för samma rader. Kör ett befintligt fixtur genom båda.
  - `parseSheetValues`:
    - Rubriken `Datum`, värdet `46000` → dagens `date` är `addDays('1899-12-30', 46000)`. Värdet `46000.75` → samma datum.
    - Text `'2026-11-03'` i Datum används som den är.
    - Timmar `7.5` → minutes 450. Timmar `4` → 240.
    - En tom cell och `null` blir `''`. Anteckningar `'- a\n- b'` blir två anteckningar.
    - Extra kolumner (`Månad`, `Vecka`, `Belopp exkl. moms (kr)`) ignoreras.
    - En rubrikrad utan `Timmar` → `missingHeaders: ['Timmar']` och `sections: []`.
    - Rubriker jämförs utan skiftläge och blanksteg runt.
    - `Status` = `'Fakturerad'` → flaggan `sheet_says_invoiced`.
  - `compareDiary`:
    - En ny dag hamnar i `parsed` och ger `newCount` 1.
    - Datum och kund som finns i appen räknas i `existingCount` och finns inte i `parsed`.
    - `' exempelkunden ab '` matchar `'Exempelkunden AB'`.
    - 4 + 4 i arket mot 8 i appen ger inget i `differs`. 4 + 4 mot 7 ger `{appMinutes: 420, sheetMinutes: 480}`.
    - Appens tid i två projekt för samma kund och dag läggs ihop.
    - Ogiltiga timmar på en befintlig dag → `sheetMinutes: null` i `differs`.
    - En rad utan giltigt datum är alltid ny.
    - En okänd kund är ny.
    - En tom Kund-cell är ny.
    - En sektion där alla dagar redan finns i appen tas bort.

- [ ] **Step 2: Kör testerna och se dem faila**
  - Kör: `TZ=Europe/Stockholm node --test tests/core/sheetPaste.test.js tests/core/diaryDrive.test.js`
  - Väntat: FAIL. Exporterna saknas.

- [ ] **Step 3: Implementera**
  - `parseSheetValues` gör så här:
    1. Läser rubrikraden i `values[0]` och kontrollerar de obligatoriska rubrikerna.
    2. Gör varje cell till text. Ett tal i Datum-kolumnen blir ett datum med `addDays`, inom samma gränser som `parseDate` i expenses.js. Andra tal blir `String(n)`. Strängar används som de är. Allt annat blir `''`.
    3. Lämnar raderna, med rubrikraden kvar, till `parseSheetRows`.
  - `compareDiary` använder nyckeln `date + '|' + namn.trim().toLowerCase()`.

- [ ] **Step 4: Kör testerna och se dem gå igenom**
  - Kör samma kommando, och sedan `npm test`.
  - Väntat: PASS, och inga befintliga tester faller.

- [ ] **Step 5: Committa** med meddelandet "Dagbok från Drive: kärnan".

### Task 2: Hämta från Dagbok på sidan Import

**Files:**
- Create: `js/diaryData.js`
- Modify: `js/expenseData.js` (exportera `driveIds`), `js/views/driveState.js`, `js/views/import.js`, `css/app.css` (om det behövs)
- Test: `tests/core/diaryData.test.js` (om logiken går att testa utan sida), `tests/ui/import.test.js`

**Interfaces:**
- Consumes: `parseSheetValues` och `compareDiary` från Task 1, samt `google.readSheet(sheetId, tab)`, `google.isConfigured()` och `google.isConnected()`.
- Produces:
  - `DIARY_TAB = 'Dagbok'`.
  - `loadDiary(api, google) →` något av:
    - `{status: 'ok', parsed, newCount, existingCount, differs}`
    - `{status: 'not_configured', missing: ('sheet'|'google')[]}`
    - `{status: 'not_connected'}`
    - `{status: 'missing_headers', missingHeaders}`
    - `{status: 'error', error: GoogleError}`
  - Appens tid hämtas med `api.selectAll('time_entries', 'select=date,minutes,projects(customers(name))&order=date,id')` och görs om till `appDays`.
  - `driveState(result, { google, reload, connectText, alert, tab = 'Kostnader', notConfiguredText })`. `tab` styr texten om saknade rubriker, och `notConfiguredText` ersätter meningen om kalkylark och kvittomapp när den anges. Kostnader och Översikt ska bete sig exakt som förut.

- [ ] **Step 1: Skriv de failande UI-testerna** i `tests/ui/import.test.js` med `createFakeGoogle({ sheets })`:
  - **Hämta och importera.**
    1. Arket har tre dagar och appen har redan en av dem.
    2. Klick på **Hämta från Dagbok** ger raden "2 nya dagar i dagboken · 1 finns redan i appen".
    3. Förhandsgranskningen har två dagar. Kunden är förvald efter namn.
    4. Klick på **Importera** skickar exakt två dagar.
  - **Skiljer sig.** En befintlig dag har 8 h i appen och 7,5 h i arket. Rubriken "Skiljer sig från appen" och en rad med datum, kund, "8,0 h" och "7,5 h" visas, med den formatering som `formatHours` ger.
  - **Inga nya dagar.** Texten "Alla dagar i dagboken finns redan i appen." visas och ingen förhandsgranskning.
  - **Inte inställt.** Inget kalkylark gör att Import inte läser Google. Texten säger att kalkylarket väljs i Inställningar och har en länk dit. Kvittomappen nämns inte.
  - **Inte ansluten.** Knappen Anslut Drive visas. Efter anslutning hämtar sidan dagboken.
  - **Fel och rubriker.** Ett 401 ger "Anslut Drive igen."-läget. En saknad rubrik `Timmar` ger "Fliken Dagbok saknar rubrikerna: Timmar."
  - **Länken från Översikt.** `#/import?hamta=1` hämtar direkt när sidan öppnas.
  - **Klistra in efter Hämta.** Klistra in text och klicka Förhandsgranska. Förhandsgranskningen visar den inklistrade texten. "Texten har ändrats" visas inte efter en hämtning.
  - **Kostnader oförändrade.** Kostnader-sidans tester går fortfarande igenom.

- [ ] **Step 2: Kör testerna och se dem faila**
  - Kör: `npx playwright test tests/ui/import.test.js` (eller projektets UI-kommando i package.json).
  - Väntat: FAIL.

- [ ] **Step 3: Implementera** `loadDiary` och ändringarna i Import och driveState.
  - Hämta går genom samma `loadPreview` som inklistring. En hämtning är sin egen källa, så kontrollen "texten har ändrats" gäller bara inklistrad text.
  - Sammanfattningen använder "1 ny dag" i singular och "N nya dagar" i plural.
  - Rutan för att klistra in ligger kvar under knappen.
  - Knappen visar "Hämtar…" medan den läser.

- [ ] **Step 4: Kör testerna och se dem gå igenom**
  - Kör samma fil, och sedan `npm test`.
  - Väntat: PASS.

- [ ] **Step 5: Committa** med meddelandet "Import: hämta från Dagbok i Drive".

### Task 3: Översikt, README och dokumentationen

**Files:**
- Modify: `js/views/dashboard.js`, `README.md`, `docs/google-drive.md`
- Test: `tests/ui/dashboard.test.js`

**Interfaces:**
- Consumes: `loadDiary(api, google)` från Task 2.

- [ ] **Step 1: Skriv de failande testerna**
  - Ansluten med två nya dagar → länken "2 nya dagar i dagboken – Importera" med `href="#/import?hamta=1"`. Med en ny dag → "1 ny dag i dagboken – Importera".
  - Inga nya dagar → ingen rad.
  - Inte ansluten eller inte inställt → ingen rad. Dagboken läses inte.
  - Ett 401 vid läsning av Dagbok → ingen rad, inga sidfel och inga ohanterade rejections. Kostnadsdelen beter sig som förut.
  - Klick på länken → Import hämtar och visar sammanfattningen.

- [ ] **Step 2: Kör testerna och se dem faila**
  - Kör: `npx playwright test tests/ui/dashboard.test.js`.
  - Väntat: FAIL.

- [ ] **Step 3: Implementera**
  - Översikt startar `loadDiary` efter databasdelen utan att vänta in den. Gör det på samma sätt som kostnaderna, med try/catch så att varje fel bara döljer raden.
  - Raden ligger högst upp i innehållet, under eventuella aviseringar.
  - README: nämn Hämta från Dagbok under Import.
  - docs/google-drive.md: dagboken läses från fliken Dagbok i samma kalkylark, med rubrikerna Datum, Kund och Timmar.

- [ ] **Step 4: Kör testerna och se dem gå igenom**
  - Kör `npm test` och `npm run test:db`.
  - Väntat: PASS.

- [ ] **Step 5: Committa** med meddelandet "Översikt: nya dagar i dagboken".
