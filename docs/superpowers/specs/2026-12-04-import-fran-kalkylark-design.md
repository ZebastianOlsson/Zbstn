# Import från kalkylark – design

Godkänd av ägaren 2026-12-04.

## Varför

Ägaren skriver dagboken i ett Google-kalkylark med fliken Dagbok och tänker fortsätta göra det. Tiden ska föras över till appen när det är dags att fakturera, utan att skrivas om för hand. Det ska gå att klistra in hela arket varje gång utan att något dubbleras.

## Mål

- Klistra in rader som kopierats från kalkylarket på Import-sidan, i samma ruta som dagboken.
- Appen känner själv igen att texten kommer från ett kalkylark.
- Förhandsvisning, kontroller och sparande fungerar som för dagboken.

## Inte mål

- Ingen automatisk koppling till Google: ingen inloggning, inget API och inget publikt ark.
- En dag som ändras i arket efter inläsning uppdateras inte i appen. Den hoppas över som "Finns redan" och rättas på Tid-sidan.
- Belopp, moms, månad och vecka läses inte från arket. Appen räknar själv utifrån timpriset.

## Anti-mål

- Dubbletter vid upprepad inklistring.
- Tid som redan är fakturerad enligt arket smiter in utan att märkas.
- Dagboksimporten får inte ändra beteende.

## Tillvägagångssätt

Följande vägar övervägdes:

1. **Engångsflytt till appen.** Ägaren valde bort den eftersom arket ska fortsätta användas.
2. **Automatisk synk mot Google Sheets.** Den kräver OAuth eller ett publikt ark och ger mycket arbete för liten vinst.
3. **Inklistring av kopierade rader.** Ägaren valde den här.

Den nya rena tolkaren `parseSheetPaste` ger exakt samma `{sections}`-form som `parseDiary`. Resten av Import-sidan används därmed oförändrad: validering, kundmatchning, dubblettkontroll mot databasen och sparande.

## Beteende

- **Format.** Google Sheets kopierar som tabbseparerad text. Celler som innehåller radbrytning, tabb eller citattecken omges av `"` och har inre `"` dubblerade.
- **Igenkänning.** Den första icke-tomma raden innehåller en tabb, och dess första cell är `Datum` (oavsett skiftläge) eller ett ISO-datum. Allt annat tolkas som dagbok.
- **Kolumner.**
  - Med rubrikrad hittas kolumnerna via rubrikerna `Datum`, `Kund`, `Timmar`, `Anteckningar` och `Status`, oavsett skiftläge och ordning. Övriga kolumner ignoreras.
  - Utan rubrikrad gäller arkets ordning: A=Datum, B=Kund, C=Timmar, D=Anteckningar, E=Status.
- **Tomma rader.** En rad där Datum, Kund, Timmar och Anteckningar alla är tomma hoppas över, även om formelkolumner har värden.
- **Gruppering.**
  - En sektion skapas per kund och månad (ÅÅÅÅ-MM), i ordning efter första förekomst.
  - `customerName` är kundcellen trimmad, eller `null` om den är tom.
  - `month` är datumets månad.
  - Rader med ogiltigt datum hamnar i en egen sektion per kund med `month: null`.
  - `status` är `'none'`.
- **En dag.**
  - Datum och timmar tolkas som i dagboken: `parseIsoDate`, `checkHours` och flaggorna INVALID_DATE, MISSING_HOURS och INVALID_HOURS. `4,0` blir 240 minuter.
  - Anteckningarna tolkas rad för rad med samma regler som dagbokens punkter: punkttecken, indrag, fortsättningsrader och rader utan punkttecken.
  - `lineNumber` är radens nummer i den inklistrade tabellen, med start på 1.
- **Status i arket.** En rad vars Status är `Fakturerad`, oavsett skiftläge och blanksteg, får den nya flaggan `SHEET_SAYS_INVOICED`.
  - Etikett: "Fakturerad i arket".
  - Meddelande: "Raden har status Fakturerad i kalkylarket".
  - Det är en varning som är urkryssad som standard.
- **Dubbletter och övriga kontroller** följer av `validateImport` som i dag: "Finns redan" och "Dubblett" är urkryssade, och helg, framtida datum och många timmar flaggas.
- **Upprepad inklistring.** Arket har inget projekt per rad. För kalkylark räknas en dag som "Finns redan" när det finns tid på datumet i något projekt hos kunden som sektionens valda projekt tillhör. Dagbokens kontroll (datum och projekt) är oförändrad.
- **Saknad Status.** Saknas kolumnen Status i det inklistrade visas ett meddelande ovanför förhandsgranskningen: "Kolumnen Status saknades – kontrollera själv att ingen dag redan är fakturerad."
- **Sidan.** Under rutan står en hjälprad: "Du kan också klistra in rader från kalkylarket (Datum, Kund, Timmar, Anteckningar och Status)."
