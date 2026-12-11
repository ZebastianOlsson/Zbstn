# Uppdrag och avtal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ett nytt avsnitt "Uppdrag" på Översikt. Det läser fliken Uppdrag i kalkylarket, visar när varje uppdrag slutar, påminner i god tid före slutet och visar timmarna från appens tidposter.

**Architecture:** Tolkning och beräkning ligger i `js/core/assignments.js`, som återanvänder `parseLink` och `daysBetween` från `js/core/companyCalendar.js` (de exporteras). `js/companyData.js` får `loadAssignments`. Vyn ligger i en ny fil, `js/views/dashboardAssignments.js`, och anropas från `js/views/dashboard.js` parallellt med kalendern.

**Tech Stack:** Vanliga ES-moduler utan byggsteg, `node --test`, Playwright via `tests/ui/harness.js` och den påhittade Google i `tests/ui/google.js`.

**Spec:** `docs/superpowers/specs/2026-12-11-uppdrag-och-avtal-design.md`

## Global Constraints

- Tid är heltal i minuter och visas med `formatHours`. Datum visas som ÅÅÅÅ-MM-DD.
- Beräkningar ligger i `js/core/` och testas i `tests/core/`. Kärnan läser aldrig från nätet eller webbläsaren.
- Gränssnittstext på svenska och enligt `BRAND.md`. Texterna står exakt som i specen och den här planen.
- Publikt repo: bara påhittade värden i tester och dokumentation (t.ex. `Kund AB`, `Exempel AB`). Inga riktiga namn, datum, länkar eller Drive-id:n.
- Appen skriver aldrig i arket. Ingen ny SQL-fil.
- Text från arket visas bara som textnoder, aldrig som HTML. Länkar bara för `https://`, med `target="_blank"` och `rel="noopener"`.
- Inga AI-modellnamn i kod, kommentarer, dokumentation eller commit-meddelanden. Commit-meddelanden slutar med exakt:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_011Gd3mKzHCYzHE7vy3bECDM
  ```
- `git commit --no-verify` är förbjudet. `npm test` ska visa `# fail 0` före varje commit.

## Review Focus

1. Slut är idag: uppdraget visas som `ending` med "idag", inte som avslutat (Task 1).
2. Kundnamnet i arket skrivs med andra stora och små bokstäver eller mellanslag runt än i appen ("  kund ab "). Timmarna ska ändå hittas (Task 1).
3. Tidposter före Start eller efter idag räknas inte i timmarna (Task 1).
4. Slut och Start som datumtal från Sheets och som text ger samma resultat. En ogiltig Slut-cell ger ett fel, inte "tills vidare" (Task 1).
5. Avtal-länk som `javascript:alert(1)` eller `http://…` blir ingen länk (Task 1 och 3).

---

### Task 1: Uppdrag (kärnan)

**Files:**
- Create: `js/core/assignments.js`
- Modify: `js/core/companyCalendar.js` (exportera `parseLink` och `daysBetween`, utan att ändra dem)
- Test: `tests/core/assignments.test.js`

**Interfaces:**
- Consumes: `readTable` och `parseSheetDate` från `js/core/sheetTable.js`. `parseLink` och `daysBetween` från `js/core/companyCalendar.js`. `addDays` från `js/core/format.js`. `DashEntry` (`date`, `minutes`, `customerName`) från `js/core/dashboard.js`.
- Produces (`js/core/assignments.js`):
  - `ASSIGNMENT_HEADERS = ['Kund', 'Slut']` och `DEFAULT_REMIND_DAYS = 60`.
  - `parseAssignmentsSheet(values) -> { missingHeaders, rows: { row, customer, what, start, end, remindDays, link, note }[], problems: { row, message }[] }`.
  - `assignmentOverview(rows, entries, today) -> { items: { ...row, status: 'ending'|'active'|'upcoming', daysLeft: number|null, minutes: number, hasCustomer: boolean }[], endedCount: number }`.

Regler: se specen, avsnitten "Fliken Uppdrag" och "Beräkning", med felmeddelandena exakt som där. Påminn dagar innan får vara tal eller text med bara siffror.

Gemensamt testunderlag (`TODAY = '2026-12-11'`). Rubriker: `['Kund','Uppdrag','Start','Slut','Påminn dagar innan','Avtal','Anteckning']`.

| Rad | Kund | Uppdrag | Start | Slut | Påminn | Avtal |
|---|---|---|---|---|---|---|
| 2 | `'  kund ab '` | Utveckling | 2026-09-01 | 2027-01-31 | (tom) | `https://example.com/avtal` |
| 3 | Exempel AB | Rådgivning | (tom) | (tom) | (tom) | `javascript:alert(1)` |
| 4 | Nytt Bolag AB | (tom) | 2027-02-01 | 2027-06-30 | (tom) | (tom) |
| 5 | Gammal AB | (tom) | (tom) | 2026-11-30 | (tom) | (tom) |
| 6 | Långt AB | (tom) | (tom) | 2027-06-30 | 30 | (tom) |

Tidposter (`customerName`, `date`, `minutes`):
- Kund AB: 2026-08-31 480, 2026-09-01 480, 2026-12-10 240, 2026-12-12 480.
- Exempel AB: 2025-05-01 120.

- [ ] **Step 1: Write the failing tests** i `tests/core/assignments.test.js`:
  - **parseAssignmentsSheet:**
    - Raderna 2–6 tolkas.
    - Rad 2: `customer: 'kund ab'` (trimmad, versaler som i arket), `start: '2026-09-01'`, `end: '2027-01-31'`, `remindDays: 60` och `link: 'https://example.com/avtal'`.
    - Rad 3: `end: null` och `link: null`.
    - Rad 6: `remindDays: 30`.
    - Slut som datumtal (`46418`, alltså `serialDateToIso(46418)`) ger samma `end` som texten.
  - **Fel:**
    - Tom Kund ger `'Kund saknas.'`.
    - Slut `'snart'` ger `'Slut är inte ett datum.'`.
    - Start `'x'` ger `'Start är inte ett datum.'`.
    - Start 2027-02-01 med Slut 2027-01-01 ger `'Start ligger efter Slut.'`.
    - Påminn `'-1'`, `366` och `'2,5'` ger `'Påminn dagar innan ska vara ett heltal från 0 till 365.'`.
    - Ingen av dessa rader finns i `rows`, och radnumren stämmer.
  - **Saknade rubriker:** bara `['Kund']` ger `missingHeaders: ['Slut']`.
  - **assignmentOverview** med underlaget:
    - Ordningen på `items` är kunderna `kund ab`, `Långt AB`, `Exempel AB` och `Nytt Bolag AB`, och `endedCount === 1`.
    - `kund ab`: `status: 'ending'`, `daysLeft: 51`, `minutes: 720` (inte 08-31 före Start, inte 12-12 efter idag) och `hasCustomer: true`.
    - `Långt AB`: `status: 'active'`, `daysLeft: 201` och `hasCustomer: false`.
    - `Exempel AB`: `status: 'active'`, `daysLeft: null`, `minutes: 120` och `hasCustomer: true`.
    - `Nytt Bolag AB`: `status: 'upcoming'`.
  - **Slut idag:** en rad med Slut `2026-12-11` ger `status: 'ending'` och `daysLeft: 0`, och räknas inte i `endedCount`.
  - **Påminnelse 0:** `remindDays: 0` med Slut om 5 dagar ger `active`.
  - **Två `ending`-rader** sorteras på `end`. Lika `end` behåller radordningen.
- [ ] **Step 2: Run** `node --test tests/core/assignments.test.js` → FAIL.
- [ ] **Step 3: Implement** `js/core/assignments.js` och exportera `parseLink` och `daysBetween` i `companyCalendar.js`.
- [ ] **Step 4: Run** testet → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Kärnan för Uppdrag`.

---

### Task 2: Läsa fliken Uppdrag

**Files:**
- Modify: `js/companyData.js`
- Test: `tests/core/companyData.test.js`

**Interfaces:**
- Consumes: Task 1 `parseAssignmentsSheet`. `prepare`, `readTabs` och `missingHeadersState` i `companyData.js`.
- Produces: `ASSIGNMENTS_TAB = 'Uppdrag'` och `loadAssignments(api, google)`. Ok är `{ status: 'ok', rows, problems }`, och övriga lägen är samma som för `loadCalendar`, med `tab: 'Uppdrag'`.

- [ ] **Step 1: Write the failing tests:**
  - Lägg till `loadAssignments` i loopen över laddare för de gemensamma lägena.
  - Ett ok-test: `[['Kund','Slut'],['Kund AB','2027-01-31']]` ger en rad och läser fliken `'Uppdrag'`.
  - Saknad Slut-rubrik ger `{ status: 'missing_headers', tab: 'Uppdrag', missingHeaders: ['Slut'] }`.
  - `ASSIGNMENTS_TAB === 'Uppdrag'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** som `loadCalendar`. **Step 4: Run** → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Läsning av fliken Uppdrag`.

---

### Task 3: Översikt: Uppdrag, dokumentation och README

**Files:**
- Create: `js/views/dashboardAssignments.js` (export `assignmentsSection`)
- Modify: `js/views/dashboard.js`, `css/app.css`, `docs/google-drive.md`, `README.md`
- Test: `tests/ui/dashboard.test.js`

**Interfaces:**
- Consumes: Task 1 `assignmentOverview`. Task 2 `loadAssignments` och `ASSIGNMENTS_TAB`. `daysText` från `js/core/companyCalendar.js`. `formatHours`. `driveState`.
- Produces: `assignmentsSection(holder, { entries, today, api, google }) -> Promise<void>`.

Placering och lägen (som `calendarSection`, läs den och följ den):
- Ett fack `assignments` i `dashboard.js`: `h('section', { class: 'zb-dash__section zb-dash__assignments', 'aria-labelledby': 'zb-dash-uppdrag', hidden: true })`, direkt efter `calendar`.
- Det läses i `load()` parallellt med kalendern, med `entries` från `data.entries`, och anropet har `.catch((err) => console.error('Uppdragen gick inte att visa', err))`.
- Kostnadsrutans reload läser det också, som kalendern.
- Inte inställt eller inte anslutet: facket döljs.
- En generationsräknare per fack och en kontroll av `holder.isConnected`.
- `holder.dataset.assignments` blir `'loading'` och sedan lägets status.

Texter (exakt, från specen):
- Rubrik `h2.zb-h3` med id `zb-dash-uppdrag`: `Uppdrag`.
- Medan det läses: `Läser uppdrag från Drive…` (`zb-dash__loading`, `role="status"`).
- Per uppdrag, som en lista:
  - rubrikraden `${customer} · ${what}`, eller bara `customer`;
  - datumtexten `slutar ${end}, ${daysText(daysLeft)}`, `tills vidare` eller `börjar ${start}`;
  - länken `Avtal`;
  - för `ending`: raden `Dags att förlänga eller hitta nästa uppdrag.` och samma varningsstil som `zb-dash__date--soon`;
  - timraden `${formatHours(minutes)} sedan ${start}`, `${formatHours(minutes)}` eller `Ingen tid i appen på ${customer}.`, men ingen timrad för `upcoming`;
  - anteckningen i `zb-small`.
- Tomt: `Inga pågående uppdrag. Skriv in dina uppdrag i fliken Uppdrag.`
- `${n} avslutade uppdrag visas inte.`, eller `1 avslutat uppdrag visas inte.`
- Fel: `Rad ${row} i fliken Uppdrag: ${message}`.
- Fliken saknas: `Skapa fliken Uppdrag i kalkylarket med rubrikerna Kund och Slut.`
- Saknade rubriker och fel: `driveState(result, { google, reload: () => assignmentsSection(holder, ctx), connectText: 'Anslut Drive för att se dina uppdrag.', tab: 'Uppdrag' })`.

Dokumentation: avsnittet `## Fliken Uppdrag` i `docs/google-drive.md`, med tabellen från specen och ett exempel med påhittade värden. README får en mening om avsnittet.

- [ ] **Step 1: Write the failing UI tests** i `tests/ui/dashboard.test.js`. Låt den påhittade Google servera fliken `'Uppdrag'`, som `moneySheets` gör för de andra flikarna.
  - **Med underlaget från Task 1 (anpassat till testets datum):**
    - Avsnittet står efter Kommande datum.
    - Raderna kommer i rätt ordning, med texterna ovan.
    - `ending`-raden har påminnelsen och samma färg som ett datum inom 14 dagar i Kommande datum.
    - `Avtal` är en länk med `target="_blank"` och `rel="noopener"`, och raden med `javascript:` har ingen länk.
    - Texten `1 avslutat uppdrag visas inte.` finns.
    - `app.errors` är tomt.
  - **Fliken saknas:** texten `Skapa fliken Uppdrag …`.
  - **Inte anslutet:** avsnittet är dolt.
  - **Tom flik** (bara rubriker): `Inga pågående uppdrag. …`.
  - **Fel på en rad:** `Rad 2 i fliken Uppdrag: Kund saknas.`
- [ ] **Step 2: Run** UI-filen → de nya testerna FAIL.
- [ ] **Step 3: Implement** vyn, kopplingen, CSS, dokumentationen och README.
- [ ] **Step 4: Run** UI-filen tre gånger i rad → PASS, och `npm test` → `# fail 0`.
- [ ] **Step 5: Commit** med meddelandet `Översikt: Uppdrag`.
