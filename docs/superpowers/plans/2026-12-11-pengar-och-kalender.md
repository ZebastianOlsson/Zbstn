# Pengar i bolaget och Bolagskalender Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Två nya avsnitt på Översikt, "Pengar i bolaget" och "Kommande datum". De läser flikarna Saldo, Skatt och Bolagskalender i ägarens kalkylark.

**Architecture:** Tolkning och beräkning ligger i två nya kärnmoduler (`js/core/companyMoney.js`, `js/core/companyCalendar.js`), som delar en liten tabelläsare (`js/core/sheetTable.js`). `js/companyData.js` läser flikarna via `google.readSheet` och returnerar lägen som `expenseData.js`. Översikt ritar avsnitten i en ny vyfil (`js/views/dashboardCompany.js`), anropad från `js/views/dashboard.js` efter databasens del.

**Tech Stack:** Vanliga ES-moduler utan byggsteg, `node --test`, Playwright via `tests/ui/harness.js` och den påhittade Google i `tests/ui/google.js`.

**Spec:** `docs/superpowers/specs/2026-12-11-pengar-och-kalender-design.md`

## Global Constraints

- Pengar är heltal i öre. `Intl`, `toLocaleString`, `toFixed` och `Math.round` på pengar är förbjudna. Avrunda med `divRound` (`js/core/math.js`) och visa med `formatKronor` (`js/core/format.js`).
- Datum visas som ÅÅÅÅ-MM-DD.
- Beräkningar ligger i `js/core/` och testas i `tests/core/`. Kärnan läser aldrig från nätet eller webbläsaren.
- Gränssnittstext på svenska och enligt `BRAND.md`. Texterna står exakt som i den här planen.
- Publikt repo: bara påhittade värden i tester och dokumentation (t.ex. `Kund AB`, `Exempelbolaget AB` och id:n som `AbC_123-xyzAbC_123-xyz`). Inga riktiga belopp, datum, namn eller Drive-id:n.
- Appen skriver aldrig i arket.
- Ingen ny SQL-fil.
- Bolagsskatt: `CORPORATE_TAX_PERMILLE = 206` (20,6 %).
- Inga AI-modellnamn i kod, kommentarer, dokumentation eller commit-meddelanden. Commit-meddelanden slutar med:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_011Gd3mKzHCYzHE7vy3bECDM
  ```
- `git commit --no-verify` är förbjudet: integritetskroken ska köras.
- `npm test` ska visa `# fail 0` före varje commit som rör `js/` eller `tests/`.

## Review Focus

1. Saldo eller belopp skrivet som text med mellanslag och "kr" ("300 000,00 kr"), och negativt med minustecken. Det ska tolkas som `kronorToOre` gör (Task 1).
2. Datum som datumtal från Sheets (t.ex. 46357) och som text ÅÅÅÅ-MM-DD ska ge samma rad (Task 1 och 2).
3. Avser med andra stora och små bokstäver eller mellanslag ("  MOMS ", "preliminärskatt") ska godtas (Task 1).
4. Klar som kryssruta (`true`/`false` från Sheets) och som text ("x", "FALSE", "nej") (Task 2).
5. Länk som inte är `https://`, till exempel `javascript:alert(1)` eller `http://…`, ska inte bli en länk (Task 2 och 5).

---

### Task 1: Sheet-tabeller, resultat per år och Pengar i bolaget (kärnan)

**Files:**
- Create: `js/core/sheetTable.js`, `js/core/companyMoney.js`
- Modify: `js/core/result.js` (lägg till `resultForYear`, och låt `resultCards` använda den)
- Test: `tests/core/sheetTable.test.js`, `tests/core/companyMoney.test.js`, `tests/core/result.test.js`

**Interfaces:**
- Consumes: `kronorToOre(value)` från `js/core/expenses.js`. `parseIsoDate(text)` och `serialDateToIso(n)` från `js/core/format.js`. `vatReport(invoices, rows, year)` från `js/core/vat.js`. `countsAsRevenue` och `expenseTotals` via `result.js`. `divRound` från `js/core/math.js`.
- Produces:
  - `sheetTable.js`:
    - `readTable(values, requiredHeaders: string[]) -> { missingHeaders: string[], lines: { row: number, cell(name: string): unknown, isEmpty(name: string): boolean }[] }`. `row` är arkets radnummer (rubriken är rad 1). Helt tomma rader hoppas över. Rubriker matchas med trim, NFC och gemener, som `headerKey` i `expenses.js`.
    - `parseSheetDate(cell) -> 'ÅÅÅÅ-MM-DD' | null`, för datumtal och text.
  - `result.js`: `resultForYear(invoices, rows, year: string) -> { revenueOre, costOre, resultOre }`, med samma regler som `resultCards`.
  - `companyMoney.js`:
    - `CORPORATE_TAX_PERMILLE = 206`.
    - `BALANCE_HEADERS = ['Datum', 'Saldo']` och `TAX_HEADERS = ['Datum', 'Belopp', 'Avser', 'År']`.
    - `parseBalanceSheet(values, today) -> { missingHeaders, rows: { row, date, ore }[], problems: { row, message }[] }`.
    - `parseTaxSheet(values) -> { missingHeaders, rows: { row, date, ore, kind: 'moms'|'preliminarskatt'|'bolagsskatt', year: number }[], problems }`.
    - `companyMoney({ invoices, expenseRows, balances, taxPayments, today })`. Den returnerar `{ balance: { date, ore } | null, stale: boolean, vat: { year, owedOre, paidOre, remainingOre }[], tax: { year, resultOre, estimatedOre, paidOre, remainingOre }[], freeOre: number | null }`.
      - `balances` och `taxPayments` är `rows` från parsningen.
      - `vat` och `tax` innehåller bara år med `remainingOre > 0`, i stigande år.
      - `freeOre` är null när `balance` är null.

Felmeddelanden (`problems[].message`), exakt:
- `'Datum saknas eller är ogiltigt.'`
- `'Saldo saknas eller är inte ett tal.'`
- `'Belopp saknas, är inte ett tal eller är 0.'`
- `'Avser ska vara Moms, Preliminärskatt eller Bolagsskatt.'`
- `'År ska vara fyra siffror.'`
- `'Datumet ligger efter idag.'` (bara Saldo; raden används inte)

En rad ger bara sitt första fel, i rubrikernas ordning.

- [ ] **Step 1: Skriv de fallerande testerna**

Bygg fakturor med `tests/core/invoiceFixtures.js` eller som i `tests/core/result.test.js`. `today = '2026-12-11'`.

- `sheetTable`:
  - rubriker i annan ordning, med extra mellanslag och versaler hittas;
  - saknade rubriker listas i den ordning de begärdes;
  - en tom rad hoppas över, och radnumren följer arket;
  - `parseSheetDate(46357)` ger samma datum som `serialDateToIso(46357)`;
  - `parseSheetDate('2026-12-01')` ger `'2026-12-01'`;
  - `parseSheetDate('2026-02-30')` ger null.
- `result.resultForYear`: ger samma intäkter och kostnader som `resultCards` för innevarande år, och korrekta värden för 2025.
- `companyMoney`, huvudfallet:
  - En utfärdad faktura 2026-03-10 med `amount_ex_vat_ore: 10_000_000` och `vat_ore: 2_500_000`.
  - Inga kostnader.
  - Saldo 30 000 000 öre per 2026-12-01.
  - En Skatt-rad Preliminärskatt 500 000 öre för År 2026.
  - Förväntat:
    ```js
    assert.deepEqual(m.vat, [{ year: 2026, owedOre: 2_500_000, paidOre: 0, remainingOre: 2_500_000 }]);
    assert.deepEqual(m.tax, [{ year: 2026, resultOre: 10_000_000, estimatedOre: 2_060_000, paidOre: 500_000, remainingOre: 1_560_000 }]);
    assert.equal(m.freeOre, 25_940_000);
    assert.equal(m.stale, false);
    ```
- `companyMoney`, gränsfall:
  - Moms betald med en rad på 2 500 000 öre: `vat` blir `[]`.
  - Negativt resultat ger ingen skatterad.
  - Skatt räknas för 2025 men inte för 2024, när det finns intäkter båda åren.
  - Ett år där `box49 < 0` ger ingen momsrad och ändrar inte `freeOre`.
  - `stale` är `false` när saldot är 31 dagar gammalt (`'2026-11-10'`) och `true` vid 32 dagar (`'2026-11-09'`).
  - Inget saldo ger `freeOre === null`, men `vat` och `tax` räknas ändå.
  - Två saldon med samma datum: raden längst ned gäller.
- `parseBalanceSheet`:
  - `'300 000,00 kr'` ger 30 000 000.
  - `'-1 500'` ger -150 000.
  - 0 är giltigt.
  - Ett framtida datum hamnar i `problems` med `'Datumet ligger efter idag.'` och används inte.
  - Text i Saldo ger `'Saldo saknas eller är inte ett tal.'`.
- `parseTaxSheet`:
  - `'  MOMS '` ger `kind: 'moms'`.
  - `'preliminärskatt'` ger `'preliminarskatt'`.
  - År `'2026'` och `2026` godtas. `'26'` ger `'År ska vara fyra siffror.'`.
  - Belopp 0 ger `'Belopp saknas, är inte ett tal eller är 0.'`.
  - Okänt Avser ger sitt meddelande.
  - Saknade rubriker ger `missingHeaders`.

- [ ] **Step 2: Kör testerna och se att de fallerar**

Run: `node --test tests/core/sheetTable.test.js tests/core/companyMoney.test.js tests/core/result.test.js`
Expected: FAIL. Modulerna eller exporterna saknas.

- [ ] **Step 3: Implementera**

- `sheetTable.js` och `result.resultForYear` enligt gränssnitten.
- `companyMoney.js` enligt specens avsnitt "Beräkning":
  - Momsåren går från det tidigaste året bland fakturornas `invoice_date`, kostnadsradernas `date` och Skatt-radernas `year`, till och med årets.
  - Bolagsskatten räknas för årets och föregående år.
  - `estimatedOre = divRound(Math.max(0, resultOre) * CORPORATE_TAX_PERMILLE, 1000)`.
  - Stale betyder fler än 31 hela dagar mellan saldots datum och `today`.

- [ ] **Step 4: Kör testerna och se att de går igenom**

Run: `node --test tests/core/sheetTable.test.js tests/core/companyMoney.test.js tests/core/result.test.js`, sedan `npm test`
Expected: `# fail 0`

- [ ] **Step 5: Commit**

`git add js/core/sheetTable.js js/core/companyMoney.js js/core/result.js tests/core/sheetTable.test.js tests/core/companyMoney.test.js tests/core/result.test.js` och commit med meddelandet "Kärnan för Pengar i bolaget: flikarna Saldo och Skatt" plus släpet.

### Task 2: Bolagskalender (kärnan)

**Files:**
- Create: `js/core/companyCalendar.js`
- Test: `tests/core/companyCalendar.test.js`

**Interfaces:**
- Consumes: `readTable` och `parseSheetDate` från `js/core/sheetTable.js` (Task 1).
- Produces:
  - `CALENDAR_HEADERS = ['Datum', 'Vad']`.
  - `parseCalendarSheet(values) -> { missingHeaders, rows: { row, date, what, done: boolean, link: string | null, note: string }[], problems: { row, message }[] }`.
  - `upcoming(rows, today, days = 60) -> { overdue: Row[], soon: Row[], laterCount: number }`. Varje `Row` har också `daysLeft: number`. Klara rader räknas aldrig. Sortering: datum, och vid lika datum radnummer.
  - `daysText(daysLeft) -> string`, som ger:
    - `0` → `'idag'`
    - `1` → `'imorgon'`
    - `n > 1` → `'om n dagar'`
    - `-1` → `'igår'`
    - `n < -1` → `'|n| dagar sedan'`

Felmeddelanden, exakt:
- `'Datum saknas eller är ogiltigt.'`
- `'Vad saknas.'`

- [ ] **Step 1: Skriv de fallerande testerna** (`today = '2026-12-11'`)

- Klar:
  - `true`, `'x'`, `'ja'` och `'TRUE'` ger `done: true`.
  - `false`, `'FALSE'`, `'nej'`, `' Nej '`, tomt och saknad kolumn ger `done: false`.
- Länk:
  - `'https://www.skatteverket.se/'` behålls.
  - `'http://exempel.se'`, `'javascript:alert(1)'` och `'  '` ger `null`.
- Datum: datumtal och text ger samma `date`.
- Fel: tomt Vad ger `'Vad saknas.'`, och raden används inte.
- `upcoming`:
  - Rader 2026-12-01 (inte klar), 2026-12-11, 2026-12-25, 2027-02-09 (60 dagar), 2027-02-10 och en klar 2026-12-12 ger:
    - `overdue` = [2026-12-01] med `daysLeft: -10`;
    - `soon` = [2026-12-11, 2026-12-25, 2027-02-09];
    - `laterCount: 1`.
  - Rader med samma datum behåller arkets ordning.
- `daysText`: alla fem fallen.

- [ ] **Step 2: Kör och se att de fallerar**

Run: `node --test tests/core/companyCalendar.test.js`
Expected: FAIL. Modulen saknas.

- [ ] **Step 3: Implementera `companyCalendar.js`**

Räkna dagar mellan två ISO-datum med UTC (`Date.UTC`), så att sommartid inte påverkar.

- [ ] **Step 4: Kör och se att de går igenom**

Run: `node --test tests/core/companyCalendar.test.js`, sedan `npm test`
Expected: `# fail 0`

- [ ] **Step 5: Commit**

"Kärnan för Bolagskalender" plus släpet.

### Task 3: Läsa flikarna från Drive

**Files:**
- Create: `js/companyData.js`
- Test: `tests/core/companyData.test.js`

**Interfaces:**
- Consumes:
  - `driveIds(api)` från `js/expenseData.js`.
  - `GoogleError` från `js/google.js`. `readSheet` kastar `GoogleError('missing_tab')` när fliken saknas.
  - Parsarna från Task 1 och 2.
- Produces:
  - `BALANCE_TAB = 'Saldo'`, `TAX_TAB = 'Skatt'` och `CALENDAR_TAB = 'Bolagskalender'`.
  - `loadMoneyTabs(api, google, today)`, som ger ett av:
    - `{ status: 'ok', balance: { rows, problems }, tax: { rows, problems } }`
    - `{ status: 'not_configured', missing: ('sheet'|'google')[] }`
    - `{ status: 'not_connected' }`
    - `{ status: 'missing_tab', tab }`
    - `{ status: 'missing_headers', tab, missingHeaders }`
    - `{ status: 'error', error: GoogleError }`
  - `loadCalendar(api, google)` ger samma lägen, där ok är `{ status: 'ok', rows, problems }`.
  - Saldo och Skatt läses parallellt. Saknas båda flikarna rapporteras Saldo. Andra fel än `GoogleError` kastas vidare.

- [ ] **Step 1: Skriv de fallerande testerna**

Använd en påhittad `api` som svarar på `company_settings` med `google_sheet_id: 'AbC_123-xyzAbC_123-xyz'` (eller `null`). Använd en påhittad `google` med `isConfigured`, `isConnected` och `readSheet(sheetId, tab)`.

- `not_configured`:
  - utan ark ger `missing: ['sheet']`;
  - utan klient-id ger `['google']`.
- `not_connected` när `isConnected()` är `false`.
- `ok` med tolkade rader, och `readSheet` anropas med exakt `'Saldo'` och `'Skatt'`.
- Saknad flik Skatt ger `{ status: 'missing_tab', tab: 'Skatt' }`, och båda saknade ger `tab: 'Saldo'`.
- Saknade rubriker ger `tab` och `missingHeaders`.
- `GoogleError('expired')` ger `status: 'error'`.
- Ett `TypeError` kastas vidare.
- Samma lägen för `loadCalendar`, med `'Bolagskalender'`.

- [ ] **Step 2: Kör och se att de fallerar**

Run: `node --test tests/core/companyData.test.js`
Expected: FAIL.

- [ ] **Step 3: Implementera `js/companyData.js`** enligt mönstret i `js/diaryData.js`.

- [ ] **Step 4: Kör och se att de går igenom**

Run: `node --test tests/core/companyData.test.js`, sedan `npm test`
Expected: `# fail 0`

- [ ] **Step 5: Commit**

"Läsning av flikarna Saldo, Skatt och Bolagskalender" plus släpet.

### Task 4: Översikt: Pengar i bolaget

**Files:**
- Create: `js/views/dashboardCompany.js`
- Modify: `js/views/dashboard.js`, `css/app.css`, `docs/google-drive.md`
- Test: `tests/ui/dashboard.test.js`

**Interfaces:**
- Consumes:
  - `loadMoneyTabs` och `TAX_TAB`/`BALANCE_TAB` (Task 3).
  - `companyMoney` (Task 1).
  - `driveState(result, { google, reload, connectText, alert, tab })` för `missing_headers` och `error`.
- Produces: `moneySection(holder, { invoices, expenseRows, today, api, google })` i `dashboardCompany.js`. Den läser flikarna, ritar i `holder` och sätter `holder.dataset.money` till `'loading'`, `'ok'`, eller lägets `status`. Task 5 lägger kalendern i samma fil.

Placering:
- I `draw()` läggs en ny hållare `money` (`section.zb-dash__section.zb-dash__money`, `aria-labelledby` på rubriken) direkt efter `holders.costs`.
- `readCosts` anropar `moneySection` bara när kostnaderna är `ok`, och skickar `result.rows`. Kvittomappen listas därmed en gång.
- När kostnaderna inte är `ok` är hållaren tom och dold (`hidden`).

Texter, exakt:
- Rubrik `'Pengar i bolaget'`. Totalrad `'Fritt att använda'`.
- Delar:
  - `` `Saldo på företagskontot ${date}` ``;
  - `` `Moms ${year} att betala` ``, som länk till `#/moms?ar=${year}`;
  - `` `Bolagsskatt ${year}, uppskattad` ``.
  - Moms och skatt visas negativa med `formatKronor(-remainingOre)`.
- Underrad för bolagsskatten:
  - `` `20,6 % av resultatet ${formatKronor(resultOre)}, minus betald preliminärskatt ${formatKronor(paidOre)}` ``;
  - när `paidOre === 0`, utan "minus …".
- Gammalt saldo: `` `Saldot är från ${date}. Skriv in ett nytt i fliken Saldo.` ``
- Inget saldo: `'Skriv in saldot på företagskontot i fliken Saldo (rubrikerna Datum och Saldo).'`. Ingen total visas, men moms och skatt visas.
- Fast not: `'Uppskattning. Lön, arbetsgivaravgifter och annat som inte finns i appen räknas inte. Stäm av med Eva.'`
- Saknad flik:
  - `'Skapa fliken Saldo i kalkylarket med rubrikerna Datum och Saldo.'`
  - `'Skapa fliken Skatt i kalkylarket med rubrikerna Datum, Belopp, Avser och År.'`
- Radfel: listas i en `ul` som `` `Rad ${row} i fliken ${tab}: ${message}` ``.
- Negativ total: totalen får klassen `zb-dash__value--negative`, med samma färg som `.zb-invoices__status--overdue`.

- [ ] **Step 1: Skriv de fallerande gränssnittstesterna** i `tests/ui/dashboard.test.js`

Utgå från `sheetsWith`. Lägg till en hjälpfunktion som svarar per flik: `'Kostnader'`, `'Dagbok'`, `'Saldo'`, `'Skatt'`, och 400 "Unable to parse range" för en flik som saknas. Räkna förväntade belopp med `companyMoney` från kärnan, med samma fakturor och `COSTS`, inte med handskrivna siffror.

- Totalen och de tre delarna med rätt belopp och texter, och momslänken.
- Ett saldo som är 40 dagar gammalt visar påminnelsen.
- Saknad flik Skatt visar sin text, ingen total, och resten av Översikt fungerar.
- En rad med fel visar `'Rad 3 i fliken Skatt: Avser ska vara Moms, Preliminärskatt eller Bolagsskatt.'`.
- När Drive inte är anslutet finns inget avsnitt med rubriken Pengar i bolaget. Kostnadsrutan visar Anslut Drive som idag.
- Kvittomappen listas en gång: räkna anrop till Drive-listningen.
- `app.errors` är tomt i alla tester.

- [ ] **Step 2: Kör och se att de fallerar**

Run: `TZ=Europe/Stockholm node --test --test-name-pattern='Pengar i bolaget' tests/ui/dashboard.test.js`
Expected: FAIL.

- [ ] **Step 3: Implementera**

- `moneySection` och kopplingen i `dashboard.js`, samt CSS inom `BRAND.md` och befintliga `zb-dash__`-klasser.
- I `docs/google-drive.md`: avsnitten "Fliken Saldo" och "Fliken Skatt", med rubrikerna och ett exempel med påhittade värden.

- [ ] **Step 4: Kör och se att de går igenom**

Run: samma mönster, sedan hela `tests/ui/dashboard.test.js` tre gånger, och sist `npm test`
Expected: `# fail 0` varje gång

- [ ] **Step 5: Commit**

"Översikt: Pengar i bolaget" plus släpet.

### Task 5: Översikt: Kommande datum, och README

**Files:**
- Modify: `js/views/dashboardCompany.js`, `js/views/dashboard.js`, `css/app.css`, `docs/google-drive.md`, `README.md`
- Test: `tests/ui/dashboard.test.js`

**Interfaces:**
- Consumes: `loadCalendar` och `CALENDAR_TAB` (Task 3). `upcoming` och `daysText` (Task 2). Hållarmönstret från Task 4.
- Produces: `calendarSection(holder, { api, google, today })`. Den sätter `holder.dataset.calendar` till `'loading'`, `'ok'` eller lägets `status`.

Placering och läsning:
- Hållaren ligger direkt efter `money`.
- Den läses i `load()` parallellt med `readCosts` och `readDiary`, och väntar inte på kostnaderna.
- `not_configured` och `not_connected` ger en dold hållare.
- Kostnadsrutans `reload` (efter Anslut Drive eller Försök igen) läser också kalendern.

Texter och utseende, exakt:
- Rubrik `'Kommande datum'`.
- Varje rad visar datum, `daysText`, Vad, och länken `'Öppna'` (bara `https://`, `target="_blank"`, `rel="noopener"`). Anteckningen visas i liten text under.
- Passerade rader kommer först och får felstil (klassen `zb-dash__date--overdue`).
- Rader med `0 ≤ daysLeft ≤ 14` får varningsstil (`zb-dash__date--soon`).
- `'Inga datum de närmaste 60 dagarna.'` när `overdue` och `soon` är tomma.
- `'1 datum senare.'` eller `` `${n} datum senare.` `` när `laterCount > 0`.
- Saknad flik: `'Skapa fliken Bolagskalender i kalkylarket med rubrikerna Datum och Vad.'`
- Radfel: `` `Rad ${row} i fliken Bolagskalender: ${message}` ``.

- [ ] **Step 1: Skriv de fallerande gränssnittstesterna** (`NOW` i testerna ger `today`)

- Ordning och texter för en passerad rad, en rad idag och en om 20 dagar. Klara rader syns inte, och "N datum senare." visas.
- `'Öppna'` finns för `https://` men inte för `javascript:alert(1)`. Länken har `rel="noopener"`.
- Saknad flik visar texten.
- Inga rader inom 60 dagar visar tomtexten.
- Kalendern ritas även när fliken Kostnader svarar med fel.
- Efter Anslut Drive i kostnadsrutan visas kalendern.
- `app.errors` är tomt.

- [ ] **Step 2: Kör och se att de fallerar**

Run: `TZ=Europe/Stockholm node --test --test-name-pattern='Kommande datum' tests/ui/dashboard.test.js`
Expected: FAIL.

- [ ] **Step 3: Implementera**

- `calendarSection`, kopplingen och CSS.
- I `docs/google-drive.md`: avsnittet "Fliken Bolagskalender".
- I README: en mening om "Pengar i bolaget" och "Kommande datum" i stycket om Översikt, och i stycket om Google Drive.

- [ ] **Step 4: Kör och se att de går igenom**

Run: samma mönster, sedan hela `tests/ui/dashboard.test.js` tre gånger, och sist `npm test`
Expected: `# fail 0` varje gång

- [ ] **Step 5: Commit**

"Översikt: Kommande datum" plus släpet.
