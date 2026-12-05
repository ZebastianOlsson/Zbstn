# Dagbok från Drive – design

Godkänd av ägaren 2026-12-05 ("låter bra, kör").

## Varför

Ägaren för sin dagbok i fliken **Dagbok** i samma Google-kalkylark som fliken Kostnader. Kolumnerna är Datum, Kund, Timmar, Anteckningar och Status, och efter dem kommer egna kolumner som Månad, Vecka och Belopp. I dag kopierar ägaren rader ur arket och klistrar in dem på sidan Import. Ägaren vill sköta så mycket som möjligt i Drive och låta appen visa resultatet. Därför ska appen själv kunna hämta dagboken, utan att något kopieras.

## Mål

- Sidan Import får knappen **Hämta från Dagbok**. Den läser fliken Dagbok direkt från Drive. Appen använder samma Google-anslutning och samma kalkylarkslänk som Kostnader.
- Bara dagar som **inte redan finns i appen** går till förhandsgranskningen. Därefter fungerar allt som vid inklistring: rättning, val av kund och projekt per månad, och Importera.
- En sammanfattningsrad visar hur många dagar som är nya och hur många som redan finns i appen.
- **Skiljer sig från appen**: en lista över dagar som redan finns i appen men har andra timmar i arket. Den visar datum, kund, appens timmar och arkets timmar.
- På Översikt visas raden **"N nya dagar i dagboken – Importera"**. Länken öppnar Import och hämtar dagboken direkt.

## Inte mål

- Appen skriver aldrig i arket. Den sätter till exempel inte Status = Fakturerad.
- Ingen automatisk import. Ägaren godkänner alltid genom att klicka på Importera.
- Ingen automatisk rättning av dagar som skiljer sig. Ägaren rättar själv i Tid eller i arket.
- Anteckningar jämförs inte. Bara timmarna avgör om en dag skiljer sig.

## Anti-mål (misslyckat även om det tekniskt fungerar)

- **En rad i arket som tyst faller bort.** Rader utan giltigt datum eller med ogiltiga timmar räknas som nya. De visas i förhandsgranskningen med felet.
- **En dag som importeras två gånger.** Det får inte hända, inte heller när kundnamnet skiljer sig i stora och små bokstäver eller i blanksteg runt namnet.
- **En siffra i sammanfattningen som inte går att följa.** Sammanfattningen säger hur många dagar som är nya, hur många som redan finns och hur många som skiljer sig.

## Tillvägagångssätt

Två sätt övervägdes:

- **A. Arket läses in i appen (valt).** Hämta-knappen fyller importflödet med arkets nya dagar. Tiden sparas i appen som i dag, så en fakturerad timme ligger fast i appen även om arket ändras senare.
- **B. Arket är sanningen.** Appen läser timmarna live varje gång och har ingen import. Det ger noll klick, men fakturor och tidrapporter kan ändras när arket ändras, och fakturadelen skulle behöva byggas om. Valdes bort.

Ägaren valde A.

## Hur det fungerar

### Läsa arket

- Fliken heter `Dagbok`. Appen läser den med `google.readSheet(sheetId, 'Dagbok')`, som redan finns, med samma kalkylark-id som Kostnader.
- Cellerna kommer som råvärden:
  - Ett datum är ett serienummer som omvandlas med `addDays('1899-12-30', floor(n))`. Text i formen ÅÅÅÅ-MM-DD används som den är.
  - Timmar är tal och görs om till text som `checkHours` förstår. Ingen avrundning med flyttal får förekomma.
  - Övriga värden blir text.
- Därefter går raderna genom **samma tolkning som inklistrade kalkylarksrader**. Det gäller rubrikraden, kolumnerna efter namn, en sektion per kund och månad, och flaggan "arket säger fakturerad". Kolumner som inte används ignoreras, till exempel Månad, Vecka och Belopp.
- En rubrikrad krävs. Saknas Datum, Kund eller Timmar visas ett fel som säger vilka rubriker som saknas.

### Ny eller redan i appen

- En dag i arket finns redan i appen om appen har tid **på samma datum för kunden med samma namn**, i något av kundens projekt. Namnen jämförs utan skillnad på stora och små bokstäver och utan blanksteg runt namnet. Det är samma regel som den befintliga dubblettkontrollen för inklistrade arkrader.
- En dag vars kund inte finns i appen är ny. Förhandsgranskningen erbjuder då "Skapa kunden", som i dag.
- Rader utan giltigt datum är alltid nya, se anti-målen.
- Om flera rader i arket har samma datum och kund läggs deras timmar ihop innan de jämförs.
- **Skiljer sig:** dagen finns i appen, men summan av arkets minuter för datumet och kunden är inte lika med summan av appens minuter för samma datum och kund.

### Tillstånd på Import

Tillstånden följer Kostnader. Den delade rutan `driveState` används där den passar.

- **Inte inställt:** kalkylarkslänken eller Google-inloggningen saknas. Text och länk till Inställningar. Ingen kvittomapp behövs.
- **Inte ansluten:** knappen Anslut Drive.
- **Fel:** samma texter som på Kostnader, med Försök igen.
- **Inga nya dagar:** "Alla dagar i dagboken finns redan i appen." Om några dagar skiljer sig visas listan ändå.
- Rutan för att klistra in finns kvar och fungerar som förut.

### Översikt

- Översikt läser dagboken i bakgrunden, efter databasdelen, på samma sätt som kostnaderna.
- Om det finns minst en ny dag visas raden "N nya dagar i dagboken – Importera". Länken leder till Import, som hämtar direkt.
- Raden visas inte när det inte finns några nya dagar, när Drive inte är anslutet eller inställt, och när läsningen misslyckas. Drive-rutorna för Kostnader visar redan anslutningsläget.
- Om läsningen misslyckas visas ingen text som påstår att allt är importerat.

## Testning

- Kärnan testas med `node --test`. Testerna täcker:
  - omvandlingen av celler: serienummer, ISO-text, timmar som tal, tomma celler och anteckningar på flera rader;
  - indelningen i ny, redan i appen och skiljer sig, med skiftläge och blanksteg i kundnamnet, flera rader för samma dag, rader utan datum och okänd kund.
- Sidorna testas med Playwright och den falska Google-modulen. Testerna täcker:
  - Hämta från Dagbok följt av Importera;
  - sammanfattningsraden och listan Skiljer sig;
  - varje tillstånd;
  - länken från Översikt.
- Bara påhittade data. Inga riktiga kunder, timmar eller id:n.

## Lämnas till byggaren

- Exakt layout och exakta texter, utöver de som står ovan, enligt BRAND.md.
- Hur Import-vyn håller isär en hämtad dagbok och inklistrad text, till exempel meddelandet "Texten har ändrats".
