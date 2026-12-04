# Dashboard (Översikt) – design

Ägaren godkände förslaget den 2026-12-04 ("låter bra kör"). Det bygger vidare på avsnittet Dashboard i 2026-12-03-zbstn-webb-design.md. Kostnader och resultat kommer senare, i etappen för kostnader.

## Varför

Ägaren har läst in sin tid och vill se den samlad: hur mycket som är arbetat, vad som återstår att fakturera och vad som är betalt. Varje siffra ska gå att klicka sig ned till posterna den räknats fram ur. Det är ett anti-mål i grundspecen.

## Mål

- Startsidan `#/` blir Översikt och ligger först i menyn.
- Kort, två diagram och två tabeller, alla framräknade ur tid och fakturor i databasen.
- Varje kort, stapel och tabellrad länkar till Tid, Fakturor eller Ny faktura, filtrerat på det siffran bygger på.

## Inte mål

- Kostnader, resultat och diagrammet intäkter mot kostnader. Det kommer i etappen för kostnader.
- Export, inställbara perioder och jämförelser mellan år.

## Anti-mål

- En siffra som inte stämmer med Tid- eller Fakturasidan.
- En siffra utan länk till sina poster.
- Färg som enda bärare av betydelse.
- Två y-axlar.

## Tillvägagångssätt

1. **Dashboarden nu, kostnader senare.** Ägaren valde det här.
2. Kostnader först och sedan hela dashboarden. Det ger senare nytta.

## Definitioner (mitt val, där ägaren inte bestämt)

- **Idag** är `ctx.today`. Veckor är ISO-veckor (`weeks.js`) och månader är kalendermånader.
- **Tre lägen för en tidpost.**
  - *Ofakturerad*: `invoice_id` saknas. Det är exakt den tid som Ny faktura erbjuder (`unbilledEntries`). En kreditering frigör tiden, så krediterad tid blir ofakturerad igen.
  - *I utkast*: tidposten ligger på en faktura med status `draft`.
  - *Fakturerad*: tidposten ligger på en utfärdad eller betald faktura.
- **Ofakturerat belopp (exkl. moms)** räknas per kund, månad och projekt med `lineAmount(minuter, effektivt pris)`. Det effektiva priset är projektets pris, annars kundens. Grupperingen är densamma som en månadsfaktura per kund, så beloppet blir det en sådan faktura skulle få.
- **Obetalt** är fakturor (inte kreditfakturor) som är utfärdade men inte betalda, inklusive förfallna, krediterade undantagna. Summan är `total_ore` inklusive moms. Antalet förfallna räknas med `displayStatus`.
- **Betalt i år** är fakturor med `paid_date` i innevarande år, summa `total_ore`. Från det dras kreditfakturor med `refunded_date` i innevarande år av, med deras negativa `total_ore`.
- **Snitt per arbetsdag** är minuter delat med antal dagar med tid, för innevarande månad.

## Sidan

- **Kort (rad 1):**
  - Denna vecka: timmar, med förra veckan som jämförelse. Länk till Tid för månaden.
  - Denna månad: timmar, med förra månaden som jämförelse. Länk till Tid för månaden.
  - Ofakturerat: timmar och kronor exkl. moms. Länk till tabellen "Att fakturera".
    - Har tid i utkast visas också raden "I utkast: N h", som länkar till Fakturor med filtret utkast.
- **Kort (rad 2):**
  - Obetalt: kronor inkl. moms och antal förfallna. Länk till Fakturor med filtret obetalda.
  - Betalt i år: kronor. Länk till Fakturor med filtret betalda.
  - Snitt per arbetsdag denna månad.
- **Att fakturera:** en rad per kund och månad med ofakturerad tid, med timmar och belopp. Varje rad har två länkar:
  - "Visa tid": Tid för månaden och kunden, bara ofakturerat.
  - "Fakturera": Ny faktura med kunden och månaden förvalda.
- **Diagram 1:** timmar per ISO-vecka, de senaste 26 veckorna. En serie. Stapeln länkar till Tid för den månad veckans torsdag ligger i.
- **Diagram 2:** timmar per månad i år, staplade i "Fakturerad" och "Ej fakturerad (även utkast)". Stapeln länkar till Tid för månaden.
- **Per kund:** timmar denna månad, timmar i år, ofakturerat och obetalt. Raden länkar till Tid med kunden vald.
- **Tom databas:** korten visar 0 och diagrammen en text om att det inte finns någon tid än.

## Diagram

- Ren SVG utan bibliotek.
- Färger, validerade med dataviz-validatorn mot kortytan `#FBF8F2`:
  - Fakturerad `#1E7F55`
  - Ej fakturerad `#B8821A`
  - Alla kontroller passerar. Färgerna blir tokens i `tokens.css` och nämns i BRAND.md under "Diagramfärger".
- Tunna staplar med rundad topp och 2 px mellanrum mellan staplade segment.
- Teckenförklaring och direktetiketter, så att färg aldrig är ensam bärare.
- Diskret rutnät. En y-axel.
- Hovring visar ett verktygstips med värdet. Varje stapel är en länk som går att nå med tangentbordet och har en `aria-label`.
- Under varje diagram finns en dold tabellvy med värdena, för skärmläsare.

## Nya filter som länkarna behöver

- **Tid (`#/tid`):** parametern `status=ofakturerad`. Den visar bara ofakturerade rader (`invoice_id` saknas) och syns som ett val i sidans filter.
- **Ny faktura (`#/fakturor/ny`):** parametern `m=ÅÅÅÅ-MM`. Den förväljer perioden som hela den månaden. `kund` finns redan.
- **Fakturor:** `status=unpaid`, `status=paid` och `status=draft` finns redan. Kontrollera dem.
