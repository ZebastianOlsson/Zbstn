# Dashboard (Översikt) – implementationsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Startsidan `#/` blir en översikt med kort, två diagram och två tabeller. Varje siffra länkar till de poster den bygger på.

**Architecture:**
- Alla beräkningar ligger som rena funktioner i `js/core/dashboard.js` och testas med fasta datum.
- `js/dashboardData.js` läser tid, projekt, kunder och `invoice_list` och gör om raderna till kärnans indata.
- `js/views/dashboard.js` ritar sidan, och diagrammen är ren SVG.
- Tid och Ny faktura får de URL-filter som länkarna behöver.

**Tech Stack:** ES-moduler, `node --test`, Playwright mot påhittad Supabase.

**Spec:** docs/superpowers/specs/2026-12-04-dashboard-design.md (bygger på 2026-12-03-zbstn-webb-design.md, avsnitt Dashboard)

## Global Constraints

- Pengar lagras och räknas som öre, och tid som minuter.
- Formatering sker bara via `formatKronor`, `formatHours` och ÅÅÅÅ-MM-DD (kulturoberoende). Inga `toLocaleString`, `Intl` eller `toFixed`.
- All UI följer BRAND.md.
  - Diagramfärgerna är `#1E7F55` (Fakturerad) och `#B8821A` (Ej fakturerad), som tokens i `tokens.css`.
  - Inga andra nya färger.
- Repot är publikt. Bara påhittade data i tester och fixtures ("Kund AB", "Exempelkund AB").
- Varje siffra som visas har en länk till sina poster.
- Inget diagram har två y-axlar, och färg bär aldrig betydelse ensam.
- Belopp som visas för fakturor kommer från lagrade heltal (`total_ore`). Ofakturerat räknas med `lineAmount` per kund, månad och projekt.

## Review Focus

1. Gränser för vecka och månad: idag är en måndag, en söndag, den 1:a, eller vecka 1 som börjar i december.
2. Krediterade fakturor: originalet räknas inte som obetalt, och en återbetald kredit dras av från Betalt i år.
3. Tid i utkast räknas varken som ofakturerad eller som fakturerad i korten, men som "Ej fakturerad" i diagram 2.
4. Tom databas: inga NaN, inga fel, och texten "Ingen tid registrerad än.".
5. Projektpris som saknas, så att kundens pris gäller, och två projekt med olika pris samma månad.

---

### Task 1: Beräkningar i `js/core/dashboard.js`

**Files:**
- Create: `js/core/dashboard.js`, `tests/core/dashboard.test.js`

**Interfaces:**
- Consumes:
  - `weekKey`, `weekMonday` och `compareWeek` från `weeks.js`
  - `lineAmount` och `displayStatus` från `invoice.js`
  - `divRound` från `math.js`
- Produces:
  - **`DashEntry`** = `{ date: 'ÅÅÅÅ-MM-DD', minutes: number, projectId: number, customerId: number, customerName: string, rateOre: number, state: 'unbilled'|'draft'|'billed' }`
  - **`DashInvoice`** = en rad ur `invoice_list` med fälten `id`, `customer_id`, `customer_name`, `status`, `is_credit_note`, `is_credited`, `original_paid`, `due_date`, `paid_date`, `refunded_date` och `total_ore`.
  - **`entryState(invoiceId, invoiceStatus)`** ger `'unbilled'` när `invoiceId` är null, `'draft'` när status är `'draft'` och annars `'billed'`.
  - **`dashboardCards(entries, invoices, today)`** ger:
    - `{ weekMinutes, prevWeekMinutes, monthMinutes, prevMonthMinutes,`
    - `unbilledMinutes, unbilledOre, draftMinutes,`
    - `unpaidOre, unpaidCount, overdueCount, paidThisYearOre,`
    - `monthAverageMinutes, monthWorkedDays }`
  - **`toInvoice(entries)`** ger `[{ customerId, customerName, month: 'ÅÅÅÅ-MM', minutes, amountOre }]`.
    - Bara `'unbilled'`.
    - Beloppet är summan per projekt av `lineAmount(projektets minuter, rateOre)`. Grupperas på projekt och pris.
    - Sorteras på månad och sedan kundnamn.
  - **`weeklyHours(entries, today, count = 26)`** ger `[{ week: {year, week}, monday: 'ÅÅÅÅ-MM-DD', month: 'ÅÅÅÅ-MM', minutes }]`.
    - Äldst först. Veckor utan tid får 0.
    - `month` är månaden för veckans torsdag.
  - **`monthlyHours(entries, today)`** ger `[{ month: 'ÅÅÅÅ-MM', billedMinutes, notBilledMinutes }]`.
    - Januari till och med innevarande månad.
    - `notBilledMinutes` är `unbilled` plus `draft`.
  - **`perCustomer(entries, invoices, today)`** ger `[{ customerId, customerName, monthMinutes, yearMinutes, unbilledOre, unpaidOre }]`.
    - Bara kunder med något värde skilt från 0.
    - Sorteras på kundnamn.
- Regler (från specen):
  - **Obetalt:** `displayStatus` ∈ {`issued`, `overdue`}. `overdueCount` räknar `overdue`.
  - **Betalt i år:** summan av `total_ore` för fakturor som inte är kreditfakturor och har `paid_date` i årets år. Därtill läggs `total_ore` (som är negativt) för kreditfakturor med `refunded_date` i årets år.

- [ ] **Step 1: Skriv failande tester.** Använd fasta datum och påhittade kunder.

```js
test('vecka och månad med jämförelse, idag en måndag', ...)          // today 2026-11-30 (måndag v49)
test('vecka 1 som börjar i december', ...)                           // today 2026-01-01 → v1 2026 börjar 2025-12-29
test('ofakturerat räknas per kund, månad och projekt med lineAmount', ...)
  // två projekt, 1 000 kr/h och projektpris null → kundens 900 kr/h; 7 h 20 min på ett projekt
test('utkast räknas inte som ofakturerat men som ej fakturerat i månadsdiagrammet', ...)
test('obetalt: utfärdad och förfallen räknas, krediterad och kreditfaktura inte', ...)
test('betalt i år drar av återbetald kredit samma år', ...)
test('snitt per arbetsdag denna månad', ...)                         // 3 dagar, 13 h → 4,33 h = 260 min (divRound)
test('26 veckor med nollor för veckor utan tid, äldst först', ...)
test('tom indata ger nollor och tomma listor', ...)
test('perCustomer utelämnar kunder med bara nollor', ...)
```

- [ ] **Step 2:** Run `npm run test:core`. Expected: FAIL.
- [ ] **Step 3:** Implementera. Alla funktioner är rena. Inget DOM och ingen fetch.
- [ ] **Step 4:** Run `npm run test:core`. Expected: PASS.
- [ ] **Step 5:** Commit `"Översikt: beräkningar"`.

---

### Task 2: Filter på Tid och Ny faktura

**Files:**
- Modify: `js/views/time.js`, `js/timeData.js` (vid behov), `js/views/invoiceNew.js`
- Modify: `tests/ui/time.test.js`, `tests/ui/invoices.test.js`

**Interfaces:**
- Produces:
  - **`#/tid?m=ÅÅÅÅ-MM&kund=<id>&status=ofakturerad`**
    - `status` har värdena `''` (alla) och `'ofakturerad'`.
    - Det syns som en väljare "Visa: Alla / Ofakturerad" bredvid kundfiltret.
    - `ofakturerad` visar bara rader utan `invoice_id`.
    - Summeringar och veckosummor räknas på de rader som visas.
    - Ett ogiltigt värde betyder alla.
  - **`#/fakturor/ny?kund=<id>&m=ÅÅÅÅ-MM`**
    - `m` förväljer perioden från den 1:a till månadens sista dag. Utan `m` gäller dagens förval.
    - Ett ogiltigt `m` ignoreras.

- [ ] **Step 1: Skriv failande UI-tester.**

```js
test('tid: status=ofakturerad visar bara ofakturerade rader och väljaren står på Ofakturerad', ...)
test('tid: byte av Visa uppdaterar adressen', ...)
test('ny faktura: m=2026-10 förväljer 2026-10-01–2026-10-31', ...)
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implementera. Följ hur `kund` redan läses och skrivs på båda sidorna, och lämnaregeln (leave guard) som gäller i dag.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `"Tid och Ny faktura: filter i adressen"`.

---

### Task 3: Sidan Översikt

**Files:**
- Create: `js/dashboardData.js`, `js/views/dashboard.js`, `js/views/charts.js`, `tests/ui/dashboard.test.js`
- Create: `tests/core/dashboardData.test.js`, om `dashboardData` har en ren mappningsfunktion.
- Modify:
  - `js/app.js`: route `/` till Översikt, och menyn med "Översikt" först. Inloggning landar på `#/`.
  - `css/tokens.css`: `--zb-chart-billed: #1E7F55` och `--zb-chart-unbilled: #B8821A`.
  - `css/app.css`
  - `BRAND.md`: ett kort avsnitt "Diagramfärger" med de två färgerna och deras roller.
  - `README.md`: Översikt bland sidorna.

**Interfaces:**
- Consumes: Task 1:s funktioner och Task 2:s filter i adressen.
- Produces:
  - **`loadDashboard(api)`** ger `{ entries: DashEntry[], invoices: DashInvoice[] }`.
    - Läser tidposter med projekt, kund, `invoice_id` och `invoices(status)`.
    - `rateOre` är projektets pris, annars kundens.
    - Läser `invoice_list`.
    - Använder `selectAll`.
  - **`barChart({ title, bars: [{ label, href, segments: [{ value, series }] }], series: [{ key, label, cssVar }], formatValue, ariaUnit })`** ger ett SVG-element plus en dold tabell.
    - Ett eller två staplade segment.
    - En y-axel med 3–5 runda skalsteg.
    - Varje stapel är en `<a>` med `aria-label`.
    - Verktygstips vid hovring och fokus.
    - Teckenförklaring när det finns två serier.
    - 2 px mellanrum mellan segmenten.
    - Rundad topp, 4 px.
- Sidans innehåll och länkar följer specen, avsnitten "Sidan" och "Diagram":
  - Kortens länkar:
    - vecka och månad: `#/tid?m=<innevarande>`
    - ofakturerat: ankare `#att-fakturera` på sidan
    - i utkast: `#/fakturor?status=draft`
    - obetalt: `#/fakturor?status=unpaid`
    - betalt: `#/fakturor?status=paid`
  - Att fakturera: "Visa tid" går till `#/tid?m=<månad>&kund=<id>&status=ofakturerad` och "Fakturera" till `#/fakturor/ny?kund=<id>&m=<månad>`.
  - Diagram 1, timmar per vecka: stapeln går till `#/tid?m=<month>`.
  - Diagram 2, timmar per månad i år: stapeln går till `#/tid?m=<month>`.
  - Per kund: raden går till `#/tid?m=<innevarande>&kund=<id>`.
- Texterna, ordagrant:
  - Sidrubrik: "Översikt".
  - Kortrubriker: "Denna vecka", "Denna månad", "Ofakturerat", "Obetalt", "Betalt i år", "Snitt per arbetsdag".
  - Jämförelser: "förra veckan: 33 h" och "förra månaden: 156 h".
  - Rader under korten: "N förfallna" och "I utkast: N h".
  - Avsnitt: "Att fakturera", "Timmar per vecka", "Timmar per månad i år", "Per kund".
  - Tomt läge: "Ingen tid registrerad än.".
  - Serier: "Fakturerad" och "Ej fakturerad (även utkast)".

- [ ] **Step 1: Skriv failande UI-tester.**

```js
test('översikt: kortens siffror från påhittad tid och fakturor', ...)
test('översikt: varje kort och tabellrad länkar rätt', ...)
test('översikt: Fakturera öppnar Ny faktura med kund och månad förvalda', ...)
test('översikt: staplarna är länkar med aria-label och tabellvy', ...)
test('översikt: tom databas visar nollor och Ingen tid registrerad än.', ...)
test('inloggning landar på Översikt och menyn börjar med Översikt', ...)
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implementera.
  - Kör dataviz-skillens validator på de två färgerna mot kortytan `#FBF8F2`. Den ska ge "ALL CHECKS PASS".
  - Kontrollera diagrammen mot dataviz-skillens `references/anti-patterns.md`.
- [ ] **Step 4:** Run `npm test` och `npm run test:db`. Expected: PASS.
- [ ] **Step 5:** Ta skärmbilder i 1280 px och 390 px med realistiska påhittade data, cirka 80 dagar över fyra månader och två kunder. Titta på dem och rätta sådant som krockar, klipps eller är trångt.
- [ ] **Step 6:** Commit `"Översikt: startsida med kort, diagram och tabeller"`.
