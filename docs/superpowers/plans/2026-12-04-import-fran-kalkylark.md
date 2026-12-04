# Import från kalkylark – implementationsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Klistra in rader kopierade från Google Sheets på Import-sidan och få samma förhandsvisning och samma sparande som för dagboken.

**Architecture:** En ny ren tolkare `js/core/sheetPaste.js` ger samma `{sections}`-form som `parseDiary`. Import-sidan väljer tolkare automatiskt, och resten av importflödet är oförändrat. Notraderna tolkas med en gemensam hjälpfunktion som bryts ut ur `diary.js`, utan att dagbokens beteende ändras.

**Tech Stack:** ES-moduler, `node --test`, Playwright mot en påhittad Supabase.

**Spec:** docs/superpowers/specs/2026-12-04-import-fran-kalkylark-design.md

## Global Constraints

- Samma regler som i plan 2026-12-03-etapp-1-2-webb:
  - Pengar lagras som öre och tid som minuter.
  - Datum skrivs ÅÅÅÅ-MM-DD.
  - Formatering är kulturoberoende.
  - All UI följer BRAND.md.
- Repot är publikt. Bara påhittade data i kod, tester och commits, till exempel "Kund AB", "Exempelkund AB" och "Exempelbolaget AB". Inga riktiga kundnamn och inga anteckningar från riktiga dagböcker.
- Dagbokens befintliga tester ska passera oförändrade.

## Review Focus

1. Citerade celler: radbrytning, tabb och `""` inuti en cell, CRLF, och en cell som bara är `"`.
2. Rader med tomma formelkolumner och avslutande tomma kolumner.
3. Rubrikrad i annan kolumnordning, eller med extra kolumner som Månad, Vecka och Belopp.
4. Dagbokstext som råkar innehålla en tabb tolkas fortfarande som dagbok.
5. Klistras samma ark in två gånger efter sparande ska varje dag bli "Finns redan" och vara urkryssad.

---

### Task 1: Tolkare och Import-sidan

**Files:**
- Create: `js/core/sheetPaste.js`, `tests/core/sheetPaste.test.js`
- Modify:
  - `js/core/diary.js`: bryt ut notradstolkningen och exportera den, med oförändrat beteende.
  - `js/core/importCheck.js`: ny flagga i TEXTS, och `excludesByDefault`.
  - `js/views/import.js`: tolkarval och hjälptext.
  - `tests/ui/import.test.js`
  - `tests/core/importCheck.test.js` om flaggtexterna testas där.

**Interfaces:**
- Consumes:
  - `parseIsoDate` och `checkHours` från `js/core/format.js`.
  - `createIndentTracker` och `measureIndent` från `js/core/notes.js`.
  - `FLAG` och `parseDiary` från `js/core/diary.js`.
  - `validateImport` och `excludesByDefault` från `js/core/importCheck.js`.
- Produces:
  - `FLAG.SHEET_SAYS_INVOICED = 'sheet_says_invoiced'` i `diary.js`.
    - Etikett: "Fakturerad i arket".
    - Meddelande: "Raden har status Fakturerad i kalkylarket".
    - Allvarlighet: varning. `excludesByDefault` ger `true`.
  - `parseTsv(text) → string[][]` i `sheetPaste.js`. Den tolkar Google Sheets- och Excel-TSV med citerade celler.
  - `looksLikeSheetPaste(text) → boolean`.
  - `parseSheetPaste(text) → {sections: Section[]}` i samma form som `parseDiary`. `Section` och `Day` är typedefs i `diary.js`.

- [ ] **Step 1: Skriv failande tester i `tests/core/sheetPaste.test.js`.**

```js
test('parseTsv: citerad cell med radbrytning, tabb och dubblerat citattecken', ...)
  // 'a\t"rad 1\nrad 2\t""x"""\r\nb\tc' → [['a','rad 1\nrad 2\t"x"'],['b','c']]
test('looksLikeSheetPaste känner igen rubrikrad och datumrad, inte dagbok', ...)
  // 'Datum\tKund\tTimmar' → true; '2026-09-01\tKund AB\t4,0' → true
  // 'Kund AB Dagbok september\n2026-09-01\n4h\n- a' → false; '2026-09-01\t4h' → false (färre än 3 celler)
test('rubrikrad i valfri ordning och extra kolumner ignoreras', ...)
  // Kund, Datum, Månad, Timmar, Belopp exkl. moms (kr), Anteckningar → rätt fält
test('utan rubrikrad gäller A–E', ...)
test('grupperar per kund och månad i ordning efter första förekomst', ...)
  // Kund AB sep, Exempelkund AB sep, Kund AB okt, Kund AB sep → 3 sektioner: [Kund AB, 9], [Exempelkund AB, 9], [Kund AB, 10]
test('timmar 4,0 blir 240 minuter; tom timcell ger MISSING_HOURS', ...)
test('anteckningar blir punkter med nivåer, som i dagboken', ...)
  // '- a\n  - b\nfortsättning' → [{0,'a'},{1,'b fortsättning'}] + CONTINUATION_LINE
test('rad med Status Fakturerad får SHEET_SAYS_INVOICED', ...)
test('helt tomma rader hoppas över även om formelkolumner har värden', ...)
test('ogiltigt datum ger egen sektion med month null och INVALID_DATE', ...)
test('tom kundcell ger customerName null', ...)
```

Lägg också till ett test i `tests/core/importCheck.test.js`, eller där `excludesByDefault` testas: `SHEET_SAYS_INVOICED` är en varning som är urkryssad som standard.

- [ ] **Step 2:** Kör `npm run test:core`. Expected: FAIL.

- [ ] **Step 3: Implementera.**
  - Bryt ut dagbokens nothantering ur `parseDiary` till en gemensam funktion som både `parseDiary` och `parseSheetPaste` använder. Den hanterar punkttecken, indrag, fortsättningsrad, rad utan punkttecken och LOOKS_LIKE_DATE_OR_HOURS.
  - `lineNumber` på dag och sektion är tabellradens nummer med start på 1. Rubrikraden räknas med, så att numret motsvarar raden i det inklistrade.

- [ ] **Step 4:** Kör `npm run test:core`. Expected: PASS, inklusive alla befintliga dagbokstester.

- [ ] **Step 5: Ändra Import-sidan.**
  - Använd `looksLikeSheetPaste(text) ? parseSheetPaste(text) : parseDiary(text)` överallt där sidan i dag tolkar texten.
  - Lägg till hjälpraden "Du kan också klistra in rader från kalkylarket (Datum, Kund, Timmar, Anteckningar)." under rutan.
  - UI-tester i `tests/ui/import.test.js`:

```js
test('kalkylark: inklistrade rader visas per kund och månad och sparas', ...)
test('kalkylark: dag som redan finns är urkryssad och märkt Finns redan', ...)
test('kalkylark: rad med status Fakturerad är urkryssad och märkt Fakturerad i arket', ...)
```

- [ ] **Step 6:** Kör `npm test`. Expected: PASS. Ta en skärmbild av förhandsvisningen i 1280 px.

- [ ] **Step 7:** Commit `"Import: klistra in rader från kalkylarket"`.
