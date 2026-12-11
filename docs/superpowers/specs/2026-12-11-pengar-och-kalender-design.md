# Pengar i bolaget och Bolagskalender – design

Etapp 1 av vidareutvecklingen (ägaren valde förslag 1–7, i ordningen 1+2, 3+4, 6, 7 och sist 5 efter
redovisningskonsultens besked). Ägaren svarade "A, kör på dina förslag": saldot skrivs in för hand, och
övriga val i den här designen är förslag som ägaren har godkänt att vi går vidare med.

## Syfte

Ägaren vill följa upp sitt aktiebolag i appen och ha så mycket som möjligt i sin Google Drive. Appen visar
det som finns där. Etapp 1 svarar på två frågor på Översikt:

1. **Pengar i bolaget:** hur mycket av pengarna på företagskontot är egentligen fria när moms och bolagsskatt
   är avräknade?
2. **Kommande datum:** vilka datum för bolaget (skatt, moms, deklaration, stämma, årsredovisning och egna) närmar sig?

## Mål

- Två nya avsnitt på Översikt, "Pengar i bolaget" och "Kommande datum", som läser tre nya flikar i det
  kalkylark som redan är valt under Inställningar: **Saldo**, **Skatt** och **Bolagskalender**.
- Allt ägaren skriver in finns i Drive. Appen skriver aldrig i arket.
- Varje siffra går att förstå: delarna visas under totalen.

## Inte mål

- Ingen bankkoppling. Saldot skrivs in för hand (ägarens val A).
- Ingen bokföring och inga lagregler i koden. Appen räknar inte ut lagstadgade datum. De står i fliken
  Bolagskalender, som ägaren och redovisningskonsulten kan ändra.
- Ingen ny databastabell och ingen ny SQL-fil.
- Inte lön och utdelning (etapp 5) och inte prognos för året (etapp 2).
- Ingen ny sida i menyn. Allt visas på Översikt.

## Får inte hända

- En siffra som ser exakt ut men bygger på data som inte gick att läsa. Om Kostnader, Saldo eller Skatt
  inte kan läsas visas ingen siffra för "Fritt att använda", utan ett meddelande om vad som saknas.
- Översikt får inte vänta på Drive. Databasens del ritas först, precis som idag.
- Inga riktiga belopp, datum eller id:n i repot. Testerna använder påhittade värden.

## Begränsningar

Det som redan gäller i projektet:

- Vanliga ES-moduler utan byggsteg.
- Pengar är heltal i öre. `Intl`, `toLocaleString`, `toFixed` och `Math.round` på pengar är förbjudna. Använd `divRound` i
  `core/math.js` och `formatKronor`.
- Datum visas som ÅÅÅÅ-MM-DD.
- Beräkningar ligger i `js/core/` och testas där. Vyer ligger i `js/views/`.
- Gränssnittet är på svenska och följer `BRAND.md`.
- Publikt repo: inga riktiga kundnamn, belopp eller Drive-id:n, varken i kod, tester, dokumentation eller commits.

## Flikarna

Rubrikerna står på första raden. Rubriker matchas utan hänsyn till stora och små bokstäver eller mellanslag
runt dem, på samma sätt som i `parseExpenseSheet`. Tomma rader hoppas över. Datum kan vara datumtal (Sheets)
eller text ÅÅÅÅ-MM-DD, och belopp kan vara tal eller text, på samma sätt som i fliken Kostnader (`kronorToOre`).

### Saldo

| Rubrik | Krävs | Innehåll |
|---|---|---|
| Datum | ja | dagen saldot gäller |
| Saldo | ja | belopp på företagskontot i kronor, får vara 0 eller negativt |
| Anteckning | nej | fri text, visas inte |

- Appen använder raden med senast datum som inte ligger efter idag. Har två rader samma datum gäller den
  längst ned.
- Rader med datum efter idag används inte och listas som varning ("Rad N: datumet ligger efter idag.").
- Är saldot mer än 31 dagar gammalt visas "Saldot är från ÅÅÅÅ-MM-DD. Skriv in ett nytt i fliken Saldo."

### Skatt

Inbetalningar till skattekontot som gäller moms eller bolagsskatt.

| Rubrik | Krävs | Innehåll |
|---|---|---|
| Datum | ja | dagen betalningen gjordes |
| Belopp | ja | kronor, inte 0. Negativt betyder att pengar kom tillbaka. |
| Avser | ja | `Moms`, `Preliminärskatt` eller `Bolagsskatt` (stora eller små bokstäver) |
| År | ja | året betalningen gäller, fyra siffror (t.ex. momsen för 2026 som betalas 2027 har År 2026) |
| Anteckning | nej | fri text, visas inte |

`Preliminärskatt` och `Bolagsskatt` räknas båda som betald bolagsskatt för året. Kvarskatt skrivs som
`Bolagsskatt`.

### Bolagskalender

| Rubrik | Krävs | Innehåll |
|---|---|---|
| Datum | ja | sista dag |
| Vad | ja | vad som ska göras, t.ex. "Betala preliminärskatt" |
| Klar | nej | ifylld (t.ex. x, ja eller en ikryssad kryssruta, alltså TRUE) betyder klar. Tom, FALSE eller nej betyder inte klar. |
| Länk | nej | adress som börjar med `https://`. Andra värden används inte. |
| Anteckning | nej | visas i liten text under raden |

### Rader som inte går att läsa

En rad med ogiltigt datum, belopp, Avser eller År (eller tomt Vad) används inte. Den listas under avsnittet
som "Rad N: …" med det första felet. Felen visas som varning, inte som stopp: resten av fliken används.

## Pengar i bolaget

### Beräkning (`js/core/companyMoney.js`)

Alla belopp är i öre. `today` är ÅÅÅÅ-MM-DD. `currentYear` är året i `today`.

- **Saldo:** den senaste giltiga raden enligt ovan.
- **Moms per år.** För varje år från det första år som har en faktura, en kostnad eller en Skatt-rad, till och
  med `currentYear`:
  - `momsKvar(år) = vatReport(invoices, rows, år).box49 − summan av Skatt-rader med Avser Moms och det året`.
  - Bara positiva värden räknas av. Om momsen är att få tillbaka (`box49 ≤ 0`) eller redan är betald räknas
    inget av, och inget läggs till.
- **Bolagsskatt per år,** för `currentYear` och året före:
  - `resultat(år)` = intäkter minus kostnader exkl. moms för hela året, med samma regler som `resultCards`
    (för `currentYear` blir det året hittills). Använd samma intäktsregel (`countsAsRevenue`) och
    kostnadsregel (`expenseTotals`).
  - `uppskattad(år) = divRound(max(0, resultat(år)) × 206, 1000)`, alltså 20,6 % bolagsskatt. Satsen är en
    namngiven konstant.
  - `betald(år)` = summan av Skatt-rader med Avser Preliminärskatt eller Bolagsskatt och det året.
  - `skattKvar(år) = max(0, uppskattad(år) − betald(år))`.
  - Äldre år räknas inte. De anses avslutade när slutskatten är satt.
- **Fritt att använda** = saldo − summan av `momsKvar` − summan av `skattKvar`. Värdet får vara negativt.
  När det finns ett saldo räknas bara Skatt-rader med datum på eller före saldots datum som betalda, eftersom saldot
  är en ögonblicksbild och en senare betalning annars räknas två gånger. Finns det sådana senare rader visar appen
  en rad: "Skattebetalningar efter ÅÅÅÅ-MM-DD räknas när du skriver in ett nytt saldo." Utan saldo räknas alla rader.

Funktionen tar emot redan tolkade rader och returnerar totalen och delarna, så att vyn kan visa varje del.
Den läser inget från nätet.

### Visning

Ett avsnitt med rubriken "Pengar i bolaget" på Översikt, direkt efter raden med kostnads- och resultatkorten:

```
PENGAR I BOLAGET
Fritt att använda                         182 340,00 kr
  Saldo på företagskontot 2026-12-01      300 000,00 kr
  Moms 2026 att betala                    −62 500,00 kr   → Moms
  Bolagsskatt 2026, uppskattad            −55 160,00 kr
    20,6 % av resultatet 412 000,00 kr, minus betald skatt 29 712,00 kr
Uppskattning. Lön, arbetsgivaravgifter och annat som inte finns i appen räknas inte. Stäm av med Eva.
```

- "Fritt att använda" är den stora siffran. Är den negativ används samma varningsfärg som "Förfallen".
- Momsraden länkar till `#/moms?ar=ÅÅÅÅ`. Rader med 0 visas inte.
- Bolagsskatten visas på två rader: underraden säger hur beloppet räknats.
- Saldots datum står i texten. Är saldot gammalt visas påminnelsen om ny rad.
- Saknas giltigt saldo: "Skriv in saldot på företagskontot i fliken Saldo (rubrikerna Datum och Saldo)." Ingen total.
- Varningar för rader som inte går att läsa (Saldo och Skatt) listas under avsnittet.
- Texten "Stäm av med Eva" är fast. Redovisningskonsulten heter Eva.

### Lägen

Avsnittet läses efter Kostnader, med samma rader, så att kvittomappen inte listas två gånger:

- Drive inte inställt, inte anslutet eller fel vid Kostnader: avsnittet visar inget eget, eftersom rutan för
  kostnader och resultat redan säger vad som saknas. Avsnittet visas inte alls.
- Kostnader ok, men fliken Saldo eller Skatt saknas: "Skapa fliken Saldo i kalkylarket med rubrikerna Datum och
  Saldo." eller motsvarande för Skatt (Datum, Belopp, Avser, År). Ingen total.
- Saknade rubriker: "Fliken Saldo saknar rubrikerna: …".
- Andra fel vid läsningen: felets meddelande och Försök igen, som i `driveState`.

## Kommande datum

### Beräkning (`js/core/companyCalendar.js`)

- Tolka fliken till rader `{ row, date, what, done, link, note }` plus en lista med fel.
- `upcoming(rows, today, days = 60)` returnerar rader som inte är klara, sorterade på datum (vid lika datum i
  arkets ordning):
  - `overdue`: datum före idag.
  - `soon`: från idag till och med idag + `days`.
  - `laterCount`: antal som inte är klara och ligger senare än så.
- Varje rad får `daysLeft` (heltal, 0 idag, negativt när datumet passerat).

### Visning

Ett avsnitt med rubriken "Kommande datum" på Översikt, direkt efter "Pengar i bolaget":

```
KOMMANDE DATUM
2026-12-14  om 3 dagar      Betala preliminärskatt          Öppna
2027-01-12  om 32 dagar     Betala preliminärskatt
                            Anteckning i liten text
3 datum senare.
```

- Passerade datum står först, i röd felstil, med "N dagar sedan".
- Datum inom 14 dagar markeras med varningsfärgen och "idag", "imorgon" eller "om N dagar".
- Länken "Öppna" visas bara för `https://`-adresser och öppnas i ny flik (`rel="noopener"`).
- Inga rader: "Inga datum de närmaste 60 dagarna."
- "N datum senare." visas när `laterCount > 0`, med singular för 1.
- Fel på rader listas under avsnittet, som för Saldo.

### Lägen

Bara kalkylarket och Google behövs, inte kvittomappen, som för Dagbok:

- Inte inställt: inget avsnitt.
- Inte anslutet: inget eget avsnitt, eftersom kostnadsrutan redan visar Anslut Drive. Efter en lyckad anslutning
  där läses kalendern också.
- Fliken saknas: "Skapa fliken Bolagskalender i kalkylarket med rubrikerna Datum och Vad."
- Saknade rubriker och andra fel: som för Saldo.

Kalendern läses parallellt med kostnaderna och väntar inte på dem.

## Data (`js/companyData.js`)

- `loadMoneyTabs(api, google)` läser Saldo och Skatt parallellt med `google.readSheet` och returnerar tolkade
  rader eller ett läge (`not_configured`, `not_connected`, `missing_tab` med flikens namn, `missing_headers`,
  `error`).
- `loadCalendar(api, google)` gör samma sak för Bolagskalender.
- Kalkylarkets id hämtas med `driveIds(api)` från `expenseData.js`.
- `GoogleError('missing_tab')` har ett fast meddelande om fliken Kostnader. Därför fångas den koden här och blir
  ett eget läge med flikens namn.

## Dokumentation

- `docs/google-drive.md`: ett avsnitt per flik med rubrikerna och exempel med påhittade värden.
- README: en mening om de två avsnitten på Översikt.

## Utrullning utanför repot

Efter driftsättningen skapar vi de tre flikarna i ägarens kalkylark med rubrikerna, en rullista för Avser
och en kryssruta för Klar, med Google Sheets-kopplingen. Bolagskalendern förfylls med de kända datumen för
2027 från Skatteverket och Bolagsverket, med anteckningen "Kontrollera med Eva". Ägaren skriver själv in sitt
saldo och sina skattebetalningar.

## Vad som lämnas åt byggaren

- Exakt CSS, inom `BRAND.md` och befintliga klasser (`zb-card`, `zb-dash__section`).
- Hur fel per rad formuleras, så länge raden och felet framgår.
- Var i `dashboard.js` läsningen kopplas in, så länge kvittomappen bara listas en gång och databasens del
  ritas först.

## Tillvägagångssätt som valdes bort

- **Saldot räknat från fakturor och kostnader (B):** kräver ingen inmatning, men glider från verkligheten. Lön,
  bankavgifter och uttag syns inte. Ägaren valde A.
- **Inställningar i databasen** (preliminärskatt per månad, saldo): kräver en SQL-fil och ger en andra plats
  för data. Ägaren vill ha det i Drive.
- **Lagstadgade datum i koden:** risk för fel datum och ändrade regler. Datumen står i fliken i stället.
