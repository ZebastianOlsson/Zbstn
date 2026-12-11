# Prognos och mål Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ett nytt avsnitt "Prognos och mål ÅÅÅÅ" på Översikt. Det visar prognos för årets intäkter, resultat och bolagsskatt, mål från en ny flik Mål i kalkylarket, och beläggning.

**Architecture:** Kalenderfakta (lediga dagar och arbetsdagar) ligger i `js/core/workdays.js`. Tolkningen av fliken Mål och alla beräkningar ligger i `js/core/forecast.js`. `js/companyData.js` får `loadGoals`. Vyn `forecastSection` läggs i `js/views/dashboardCompany.js` och anropas från `js/views/dashboard.js` när Kostnader gick att läsa, precis som `moneySection`.

**Tech Stack:** Vanliga ES-moduler utan byggsteg, `node --test`, Playwright via `tests/ui/harness.js` och den påhittade Google i `tests/ui/google.js`.

**Spec:** `docs/superpowers/specs/2026-12-11-prognos-och-mal-design.md`

## Global Constraints

- Pengar är heltal i öre och tid är heltal i minuter. `Intl`, `toLocaleString`, `toFixed` och `Math.round` på pengar är förbjudna. Avrunda pengar med `divRound` (`js/core/math.js`) och visa med `formatKronor` och `formatHours` (`js/core/format.js`).
- Datum visas som ÅÅÅÅ-MM-DD.
- Beräkningar ligger i `js/core/` och testas i `tests/core/`. Kärnan läser aldrig från nätet eller webbläsaren.
- Gränssnittstext på svenska och enligt `BRAND.md`. Texterna står exakt som i den här planen.
- Publikt repo: bara påhittade värden i tester och dokumentation (t.ex. `Kund AB` och id:n som `AbC_123-xyzAbC_123-xyz`). Inga riktiga belopp, datum, namn, timmar eller Drive-id:n.
- Appen skriver aldrig i arket. Ingen ny SQL-fil.
- Bolagsskatt: använd `CORPORATE_TAX_PERMILLE` (206) från `js/core/companyMoney.js`. 8 timmar per arbetsdag: `MINUTES_PER_WORKDAY = 480`.
- Inga lagregler för preliminärskatt i koden.
- Inga AI-modellnamn i kod, kommentarer, dokumentation eller commit-meddelanden. Commit-meddelanden slutar med exakt:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_011Gd3mKzHCYzHE7vy3bECDM
  ```
- `git commit --no-verify` är förbjudet: integritetskroken ska köras.
- `npm test` ska visa `# fail 0` före varje commit som rör `js/` eller `tests/`.

## Review Focus

1. `today` är 31 december, en lördag eller en helgdag, och Lediga dagar kvar är fler än arbetsdagarna som är kvar: resten av året blir 0, aldrig negativt (Task 1 och 2).
2. Värden i fliken Mål skrivna som text med mellanslag, "kr" och decimalkomma ("1 200 000 kr", "37,5") och som tal från Sheets ska tolkas lika (Task 2).
3. Bolaget började mitt i året, eller årets första tidpost är på en lördag samma dag som `today`: beläggningen räknas från första tidposten och delar aldrig med 0 (Task 2).
4. Tidposter utan pris (`rateOre` null) ger aldrig NaN. De räknas inte i snittpriset (Task 2).
5. Fliken Mål saknas, saknar rad för året eller saknar rubriken År: prognosen visas ändå, med rätt rad om vad som saknas (Task 4).

---

### Task 1: Arbetsdagar

**Files:**
- Create: `js/core/workdays.js`
- Test: `tests/core/workdays.test.js`

**Interfaces:**
- Consumes: `addDays(iso, n)` och `dayOfWeek(iso)` från `js/core/format.js` (läs hur `dayOfWeek` numrerar dagarna innan du använder den).
- Produces:
  - `MINUTES_PER_WORKDAY = 480`.
  - `easterSunday(year: number) -> 'ÅÅÅÅ-MM-DD'` (gregoriansk påskregel).
  - `daysOff(year: number) -> Set<string>`: dagarna i specens lista (nyårsdagen, trettondedag jul, långfredagen, påskdagen, annandag påsk, 1 maj, Kristi himmelsfärdsdag, nationaldagen, midsommarafton, midsommardagen, alla helgons dag, julafton, juldagen, annandag jul, nyårsafton).
  - `workdays(from: string, to: string) -> number`: dagar måndag–fredag från och med `from` till och med `to` som inte finns i `daysOff` för sitt år. 0 när `from > to`.

- [ ] **Step 1: Write the failing tests** i `tests/core/workdays.test.js`:
  - `easterSunday`: 2025 → `'2025-04-20'`, 2026 → `'2026-04-05'`, 2027 → `'2027-03-28'`.
  - `daysOff(2026)` sorterad är exakt `['2026-01-01','2026-01-06','2026-04-03','2026-04-05','2026-04-06','2026-05-01','2026-05-14','2026-06-06','2026-06-19','2026-06-20','2026-10-31','2026-12-24','2026-12-25','2026-12-26','2026-12-31']`.
  - `daysOff(2027)` innehåller `'2027-03-26'`, `'2027-05-06'`, `'2027-06-25'`, `'2027-06-26'` och `'2027-11-06'`.
  - `workdays('2026-12-21','2026-12-31') === 6`, `workdays('2026-12-12','2026-12-31') === 11`, `workdays('2026-01-01','2026-12-31') === 251`, `workdays('2027-01-01','2027-12-31') === 253`, `workdays('2026-12-31','2027-01-08') === 4` (över årsskiftet), `workdays('2026-11-10','2026-12-11') === 24`.
  - `workdays('2026-12-12','2026-12-12') === 0` (lördag) och `workdays('2026-12-31','2026-12-01') === 0`.
  - `MINUTES_PER_WORKDAY === 480`.
- [ ] **Step 2: Run** `node --test tests/core/workdays.test.js` → FAIL (modulen finns inte).
- [ ] **Step 3: Implement** `js/core/workdays.js` enligt Interfaces. Midsommarafton är fredagen 19–25 juni, midsommardagen dagen efter, alla helgons dag lördagen 31 oktober–6 november.
- [ ] **Step 4: Run** `node --test tests/core/workdays.test.js` → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** `git add js/core/workdays.js tests/core/workdays.test.js` med meddelandet `Arbetsdagar och lediga dagar` och avslutningen ovan.

---

### Task 2: Prognos, mål och beläggning (kärnan)

**Files:**
- Create: `js/core/forecast.js`
- Test: `tests/core/forecast.test.js`

**Interfaces:**
- Consumes:
  - Task 1: `workdays`, `MINUTES_PER_WORKDAY`.
  - `readTable(values, requiredHeaders)` från `js/core/sheetTable.js`. `cell(name)` ger `undefined` för en kolumn som saknas.
  - `kronorToOre(value)` från `js/core/expenses.js`.
  - `resultForYear(invoices, rows, year)` från `js/core/result.js`.
  - `toInvoice(entries)` och `weeklyHours(entries, today, count)` från `js/core/dashboard.js`.
  - `CORPORATE_TAX_PERMILLE` från `js/core/companyMoney.js`.
  - `divRound` och `addDays`.
- Produces (`js/core/forecast.js`):
  - `GOALS_HEADERS = ['År']`.
  - `parseGoalsSheet(values) -> { missingHeaders, rows: { row, year, revenueOre, weekMinutes, daysOffLeft, prelimMonthOre }[], problems: { row, message }[] }`. Ett värde som saknas eller är ogiltigt blir `null`. Rubrikerna är `År`, `Intäktsmål`, `Timmar per vecka`, `Lediga dagar kvar` och `Preliminärskatt per månad`.
  - `goalForYear(rows, year: number) -> row | null`: den sista raden med det året.
  - `yearForecast({ entries, invoices, expenseRows, goal, today })` returnerar:
    `{ year, invoicedOre, notInvoicedOre, rest: { days, minutesPerDay, hoursFrom: 'goal'|'recent', rateOre: number|null, ore, reason: 'ok'|'no_rate'|'no_hours' }, revenueOre, goalRevenueOre: number|null, goalPercent: number|null, costOre, resultOre, taxOre, prelimYearOre: number|null, prelimDiffOre: number|null }`. `goal` får vara `null`.
  - `occupancy({ entries, today, goal })` returnerar `{ start: string|null, workedMinutes, possibleMinutes, percent: number|null, recentWeekMinutes, goalWeekMinutes: number|null }`.

Regler (från specen, avsnittet Beräkning):
- Tolkning av Mål. Felmeddelandena står exakt så här:
  - År: fyra siffror, som tal eller text. Annars används raden inte, med felet `'År ska vara fyra siffror.'`.
  - Intäktsmål: `kronorToOre`, större än 0. Annars `'Intäktsmål ska vara ett belopp större än 0.'`.
  - Timmar per vecka: ett tal eller text med decimalkomma eller decimalpunkt, större än 0 och högst 80. Annars `'Timmar per vecka ska vara ett tal större än 0 och högst 80.'`. `weekMinutes` blir timmarna × 60, avrundat till hela minuter (det är tid, inte pengar).
  - Lediga dagar kvar: heltal 0–260, som tal eller text. Annars `'Lediga dagar kvar ska vara ett heltal från 0 till 260.'`.
  - Preliminärskatt per månad: `kronorToOre`, 0 eller mer. Annars `'Preliminärskatt per månad ska vara ett belopp, 0 eller mer.'`.
  - En tom cell är inget fel, bara `null`.
- `notInvoicedOre` = summan av `toInvoice` för årets tidposter med läget `unbilled` eller `draft`. Ge `draft`-poster läget `unbilled` innan anropet.
- `minutesPerDay` = `divRound(goal.weekMinutes, 5)` när målet har timmar (`hoursFrom: 'goal'`). Annars de fyra hela veckorna före innevarande vecka ur `weeklyHours(entries, today, 5)` (de fyra första), `divRound(summa, 20)` (`hoursFrom: 'recent'`).
- `rateOre` = `divRound(Σ minutes × rateOre, Σ minutes)` över årets tidposter där `rateOre` inte är null. Utan sådana blir det `null`.
- `days = max(0, workdays(addDays(today, 1), year-12-31) − (goal?.daysOffLeft ?? 0))`.
- `reason`: `no_rate` om `rateOre` är null, annars `no_hours` om `minutesPerDay` är 0, annars `ok`. `ore = divRound(days × minutesPerDay × rateOre, 60)` för `ok`, annars 0.
- `taxOre = divRound(max(0, resultOre) × CORPORATE_TAX_PERMILLE, 1000)`.
- `prelimYearOre = 12 × goal.prelimMonthOre` och `prelimDiffOre = taxOre − prelimYearOre`, annars båda `null`.
- `goalPercent = divRound(revenueOre × 100, goal.revenueOre)` när målet har intäkter.
- `occupancy`: `start` är årets första tidpostdatum (till och med `today`). `workedMinutes` är summan av minuter från `start` till och med `today`. `possibleMinutes = workdays(start, today) × MINUTES_PER_WORKDAY`. `percent = divRound(worked × 100, possible)`, eller `null` när `possible` är 0. `recentWeekMinutes = divRound(summan för de fyra veckorna, 4)`. `goalWeekMinutes = goal?.weekMinutes ?? null`.

Gemensamt testunderlag (`TODAY = '2026-12-11'`, en fredag). Alla tidposter har `customerId: 1`, `customerName: 'Kund AB'`, `projectId: 1` och `rateOre: 100000`:

| date | minutes | state |
|---|---|---|
| 2025-12-15 | 480 | billed |
| 2026-11-10 | 480 | billed |
| 2026-11-17 | 480 | billed |
| 2026-11-24 | 480 | unbilled |
| 2026-12-01 | 480 | unbilled |
| 2026-12-08 | 240 | draft |

- En faktura: `{ status: 'issued', invoice_date: '2026-11-30', amount_ex_vat_ore: 1600000, is_credit_note: false }` plus de övriga fälten som `countsAsRevenue` behöver.
- `expenseRows`: Kostnader-raden datum `2026-11-15`, Belopp inkl. moms 5000, Momssats 25, gjord med `parseExpenseSheet`, så att `exOre` blir 400000.

- [ ] **Step 1: Write the failing tests** i `tests/core/forecast.test.js`:
  - **Utan mål** (`goal: null`):
    - `invoicedOre === 1600000` och `notInvoicedOre === 2000000`.
    - `rest` är `{ days: 11, minutesPerDay: 96, hoursFrom: 'recent', rateOre: 100000, ore: 1760000, reason: 'ok' }`.
    - `revenueOre === 5360000`, `costOre === 400000`, `resultOre === 4960000` och `taxOre === 1021760`.
    - `goalRevenueOre`, `goalPercent`, `prelimYearOre` och `prelimDiffOre` är alla `null`.
  - **Med mål** `{ revenueOre: 6000000, weekMinutes: 2100, daysOffLeft: null, prelimMonthOre: 100000 }`:
    - `rest.minutesPerDay === 420`, `rest.hoursFrom === 'goal'` och `rest.ore === 7700000`.
    - `goalPercent === divRound((1600000 + 2000000 + 7700000) × 100, 6000000)`.
    - `prelimYearOre === 1200000` och `prelimDiffOre === taxOre − 1200000`.
  - **Lediga dagar:**
    - `daysOffLeft: 3` (utan timmar) ger `rest.days === 8` och `rest.ore === 1280000`.
    - `daysOffLeft: 20` ger `rest.days === 0` och `rest.ore === 0`.
  - **Årets sista dag:** `today = '2026-12-31'` ger `rest.days === 0`.
  - **Orsaker:**
    - Alla årets poster med `rateOre: null` ger `rest.reason === 'no_rate'`, `rest.rateOre === null` och `rest.ore === 0`, och inga `NaN` någonstans i resultatet.
    - Inga poster de fyra senaste veckorna och inget mål ger `reason === 'no_hours'`.
  - **Negativt resultat:** ger `taxOre === 0`.
  - **occupancy** med underlaget:
    - `start === '2026-11-10'`, `workedMinutes === 2160`, `possibleMinutes === 24 × 480`, `percent === divRound(216000, 11520)` och `recentWeekMinutes === 480`.
    - `goalWeekMinutes` är `null` utan mål och `2100` med mål.
  - **occupancy utan tid i år:** `start === null`, `percent === null` och `workedMinutes === 0`.
  - **occupancy när första tidposten är på en lördag samma dag som `today`:** `today = '2026-12-12'` och en post 2026-12-12 som är årets enda ger `possibleMinutes === 0` och `percent === null`.
  - **parseGoalsSheet:**
    - Rubriker `['År','Intäktsmål','Timmar per vecka','Lediga dagar kvar','Preliminärskatt per månad']` och raden `[2026, '1 200 000 kr', '37,5', '5', 8000]` ger `{ row: 2, year: 2026, revenueOre: 120000000, weekMinutes: 2250, daysOffLeft: 5, prelimMonthOre: 800000 }`.
    - Raden `['2027', 1200000, 35, 0, 0]` ger samma sorts värden: `weekMinutes: 2100`, `daysOffLeft: 0` och `prelimMonthOre: 0`.
    - Bara rubriken `År` och raden `[2026]` ger alla värden `null` och inga fel.
    - Ogiltiga värden (`'många'`, `0` för timmar, `81`, `'2,5'` för dagar, `-1` för preliminärskatt, `0` för intäktsmål) ger `null` och ett fel per värde med de exakta texterna ovan och rätt radnummer.
    - År `'26'` gör att raden inte används, med felet `'År ska vara fyra siffror.'`.
    - Rubriken År saknas: `missingHeaders` är `['År']`.
  - **goalForYear:** två rader för 2026 ger den sista. Inget år ger `null`.
- [ ] **Step 2: Run** `node --test tests/core/forecast.test.js` → FAIL.
- [ ] **Step 3: Implement** `js/core/forecast.js` enligt Interfaces och reglerna.
- [ ] **Step 4: Run** `node --test tests/core/forecast.test.js` → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** `js/core/forecast.js` och `tests/core/forecast.test.js` med meddelandet `Kärnan för Prognos och mål`.

---

### Task 3: Läsa fliken Mål

**Files:**
- Modify: `js/companyData.js`
- Test: `tests/core/companyData.test.js`

**Interfaces:**
- Consumes: Task 2 `parseGoalsSheet`. `prepare`, `readTabs` och `missingHeadersState` som redan finns i `companyData.js`.
- Produces: `GOALS_TAB = 'Mål'` och `loadGoals(api, google)`. Den ger `{ status: 'ok', rows, problems }`, eller samma lägen som `loadCalendar` (`not_configured`, `not_connected`, `missing_tab` med `tab: 'Mål'`, `missing_headers` med `tab: 'Mål'`, `error`).

- [ ] **Step 1: Write the failing tests** i `tests/core/companyData.test.js`:
  - Lägg till `loadGoals` i den befintliga loopen över laddare som testar not_configured, not_connected, missing_tab och error, med fliken Mål.
  - Ett ok-test där `[['År','Intäktsmål'],[2026, 1000]]` ger `status: 'ok'`, en rad med `year: 2026` och `revenueOre: 100000`, och läser fliken `'Mål'`.
  - Utan rubriken År ger det `{ status: 'missing_headers', tab: 'Mål', missingHeaders: ['År'] }`.
  - `GOALS_TAB === 'Mål'`.
- [ ] **Step 2: Run** `node --test tests/core/companyData.test.js` → FAIL.
- [ ] **Step 3: Implement** `loadGoals` som `loadCalendar`.
- [ ] **Step 4: Run** testet → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Läsning av fliken Mål`.

---

### Task 4: Översikt: Prognos och mål, dokumentation och README

**Files:**
- Modify: `js/views/dashboardCompany.js` (ny export `forecastSection`), `js/views/dashboard.js` (nytt fack `forecast` och anropet), `css/app.css`, `docs/google-drive.md`, `README.md`
- Test: `tests/ui/dashboard.test.js`

**Interfaces:**
- Consumes: Task 2 (`yearForecast`, `occupancy`, `goalForYear`) och Task 3 (`loadGoals`, `GOALS_TAB`). `driveState` från `js/views/driveState.js`. `formatKronor` och `formatHours`.
- Produces: `forecastSection(holder, { entries, invoices, expenseRows, today, api, google })`.

Placering och lägen:
- `dashboard.js`:
  - Ett nytt fack `forecast`: `h('section', { class: 'zb-dash__section zb-dash__forecast', 'aria-labelledby': 'zb-dash-prognos-och-mal', hidden: true })`. Det står direkt efter `money` och före `calendar`.
  - `readCosts` döljer och tömmer facket som den gör med `money`, och tar bort `dataset.forecast`.
  - När Kostnader är ok anropar den `forecastSection(holders.forecast, { entries, invoices, expenseRows: result.rows, today, api, google })` utan att vänta. `entries` är `data.entries` från `load()`: skicka dem vidare till `readCosts`.
- `forecastSection`:
  - Visar facket, sätter `holder.dataset.forecast = 'loading'` och ritar rubriken plus `'Läser mål från Drive…'` (som `zb-dash__loading`, `role="status"`).
  - Läser sedan `loadGoals(api, google)`, och ritar om med `holder.dataset.forecast = 'ok'` och `holder.dataset.goals = <lägets status>`.
  - Ett undantag från `loadGoals` behandlas som läget `failed` (`console.error`).
  - En generationsräknare per fack hindrar en äldre läsning från att skriva över en nyare, som i `calendarSection`.
  - Avbryt om `holder.isConnected` är falskt.

Texter (exakt):
- Rubrik (`h2.zb-h3`, id `zb-dash-prognos-och-mal`): `Prognos och mål ${year}`.
- Stor siffra: etiketten `Intäkter i år, prognos` och värdet `formatKronor(revenueOre)` (klassen `zb-dash__value`).
- Målrad, när `goalRevenueOre` finns: `Mål ${formatKronor(goalRevenueOre)}, ${goalPercent} %`.
- Rader med belopp i samma radstil som Pengar i bolaget (`zb-dash__moneyrow` eller egna klasser med samma utseende), i den här ordningen:
  - `Fakturerat`, med `invoicedOre`.
  - `Tid som inte är fakturerad`, med `notInvoicedOre`.
  - `Resten av året`, med `rest.ore` och en underrad:
    - för `ok`: `${days} arbetsdagar × ${formatHours(minutesPerDay)}` + (`hoursFrom === 'recent'` ? ` (snitt de senaste 4 veckorna)` : ``) + ` × ${formatKronor(rateOre)} per timme`;
    - för `no_rate`: `Ingen tid med pris i år, så resten av året räknas inte.`;
    - för `no_hours`: `Ingen tid de senaste 4 veckorna och inget mål för timmar per vecka, så resten av året räknas inte.`
  - `Kostnader i år`, med `formatKronor(-costOre)`.
  - `Resultat, prognos`, med `resultOre`. Är det negativt får beloppet klassen `zb-dash__value--negative` eller samma färg.
  - `Bolagsskatt, prognos`, med `taxOre` och underraden `20,6 % av resultatet.` Med preliminärskatt läggs till: ` Debiterad preliminärskatt för året ${formatKronor(prelimYearOre)}, skillnad ${formatKronor(prelimDiffOre)}.`
  - `Beläggning i år`, med värdet `${percent} %` (utelämnas när `percent` är null) och underraden `${formatHours(workedMinutes)} av ${formatHours(possibleMinutes)} möjliga sedan ${start}, 8 h per arbetsdag`. Utan tid i år (`start === null`) är raden i stället texten `Ingen tid i år ännu.`
  - `Snitt de senaste 4 veckorna`, med värdet `${formatHours(recentWeekMinutes)} per vecka` + (`goalWeekMinutes` ? `, mål ${formatHours(goalWeekMinutes)}` : ``).
- Rad om målen (`p.zb-body`):
  - läget `missing_tab`: `Skapa fliken Mål i kalkylarket med rubrikerna År, Intäktsmål och Timmar per vecka för att sätta mål.`;
  - läget `ok` utan rad för året: `Lägg till en rad för ${year} i fliken Mål för att sätta mål.`;
  - läget `missing_headers`, `error` eller `failed`: en ruta med `driveState(result, { google, reload: () => forecastSection(holder, ctx), connectText: 'Anslut Drive för att se dina mål.', tab: 'Mål', alert: false })` under prognosen. Läs `driveState` för vilka fält den tar.
- Fel på rader (`problems`): en lista `Rad ${row} i fliken Mål: ${message}`.
- Fast not (`p.zb-small.zb-dash__sub`): `Prognos som bygger på din tid och dina fakturor hittills. Stäm av med Eva om preliminärskatten behöver ändras.`
- Prognosen ritas med `goal = null` i alla lägen utom `ok`.

Dokumentation:
- `docs/google-drive.md`: ett avsnitt `## Fliken Mål` med tabellen över rubrikerna från specen, två meningar om att bara År krävs och att raden för innevarande år används, och ett exempel med påhittade värden.
- `README.md`: en mening om att Översikt visar en prognos för året, mål från fliken Mål och beläggning.

- [ ] **Step 1: Write the failing UI tests** i `tests/ui/dashboard.test.js`. Utöka `moneySheets` (eller motsvarande) så att den kan servera `'Mål'`:
  - **Prognos med mål:**
    - Avsnittet `Prognos och mål ${år}` står efter Pengar i bolaget och före Kommande datum.
    - Den stora siffran och raderna Fakturerat, Tid som inte är fakturerad, Resten av året, Kostnader i år, Resultat, prognos och Bolagsskatt, prognos har de belopp som `yearForecast` ger för samma underlag.
    - Målraden och preliminärskatten finns, med värden räknade av kärnan, inte skrivna för hand.
    - `app.errors` är tomt.
  - **Fliken Mål saknas:** prognosen visas, raden `Skapa fliken Mål …` finns och ingen målrad.
  - **Ingen rad för året:** raden `Lägg till en rad för ${år} i fliken Mål för att sätta mål.`
  - **Rubriken År saknas:** prognosen visas och driveState-rutan säger att rubriken saknas.
  - **Kostnader går inte att läsa** (fliken Kostnader saknas): avsnittet är dolt.
  - **Fel på en rad i Mål:** `Rad 2 i fliken Mål: Timmar per vecka ska vara ett tal större än 0 och högst 80.`
  - **Negativt resultat:** resultatbeloppet har samma färg som `Fritt att använda` när det är negativt (jämför beräknad stil).
- [ ] **Step 2: Run** `npm test -- tests/ui/dashboard.test.js` eller `TZ=Europe/Stockholm node --test tests/ui/dashboard.test.js` → de nya testerna FAIL.
- [ ] **Step 3: Implement** `forecastSection`, kopplingen i `dashboard.js`, CSS, dokumentationen och README.
- [ ] **Step 4: Run** UI-filen tre gånger i rad → PASS varje gång, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Översikt: Prognos och mål`.
