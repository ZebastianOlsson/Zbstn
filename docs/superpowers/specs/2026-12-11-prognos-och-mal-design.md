# Prognos och mål – design

Etapp 2 av vidareutvecklingen (förslag 3 "Prognos för året" och 4 "Mål och beläggning"). Ägaren svarade
"kör etapp 2" och har tidigare sagt "kör på dina förslag". Valen i den här designen är därför förslag som
ägaren har godkänt att vi går vidare med.

## Syfte

Ägaren driver ett konsultbolag med en person. Översikt visar redan vad som hänt i år. Etapp 2 svarar på
frågor framåt:

1. **Prognos:** hur stora blir intäkterna, resultatet och bolagsskatten för hela året om det fortsätter som nu?
2. **Mål:** når jag mitt intäktsmål, och arbetar jag så många timmar som jag vill?
3. **Beläggning:** hur stor del av de möjliga arbetstimmarna i år har jag rapporterat tid på?
4. **Preliminärskatt:** stämmer den debiterade preliminärskatten med prognosen?

## Mål

- Ett nytt avsnitt på Översikt, "Prognos och mål ÅÅÅÅ", direkt efter "Pengar i bolaget".
- Målen skrivs in i en ny flik **Mål** i kalkylarket som redan är valt under Inställningar. Appen skriver
  aldrig i arket.
- Varje siffra går att förstå: delarna och hur de räknats står under totalen.

## Inte mål

- Inga lagregler för preliminärskatt i koden (t.ex. gränser för när en ny preliminär deklaration krävs).
  Appen visar skillnaden och hänvisar till redovisningskonsulten.
- Ingen prognos för kostnader framåt. Kostnaderna är årets hittills, som i Resultat i år.
- Ingen ny databastabell och ingen ny SQL-fil. Ingen ny sida i menyn.
- Inte lön och utdelning (etapp 5).

## Får inte hända

- En prognos som ser exakt ut men bygger på data som saknas. Om underlaget saknas för en del står det i
  klartext vad som saknas, och den delen räknas som 0.
- Översikt får inte vänta på Drive. Databasens del ritas först, som idag.
- Inga riktiga belopp, datum, timmar eller id:n i repot. Testerna använder påhittade värden.

## Begränsningar

Samma som i projektet i övrigt:

- Vanliga ES-moduler utan byggsteg.
- Pengar är heltal i öre och tid är minuter. `Intl`, `toLocaleString`, `toFixed` och `Math.round` på pengar
  är förbjudna. Avrunda med `divRound` och visa med `formatKronor` och `formatHours`.
- Datum visas som ÅÅÅÅ-MM-DD.
- Beräkningar ligger i `js/core/` och testas där. Kärnan läser aldrig från nätet eller webbläsaren.
- Gränssnittet är på svenska och följer `BRAND.md`.
- Publikt repo: bara påhittade värden.

## Arbetsdagar (`js/core/workdays.js`)

- `daysOff(year)` ger de svenska helgdagar och aftnar som brukar vara lediga, som ÅÅÅÅ-MM-DD:
  - nyårsdagen 01-01 och trettondedag jul 01-06;
  - långfredagen, påskdagen och annandag påsk (från påskdagen, beräknad med den gregorianska påskregeln);
  - första maj 05-01;
  - Kristi himmelsfärdsdag (påskdagen + 39 dagar);
  - nationaldagen 06-06;
  - midsommarafton (fredagen 19–25 juni) och midsommardagen (lördagen 20–26 juni);
  - alla helgons dag (lördagen 31 oktober–6 november);
  - julafton, juldagen, annandag jul och nyårsafton (12-24, 12-25, 12-26, 12-31).
- `workdays(from, to)` räknar dagar måndag–fredag från och med `from` till och med `to` som inte är lediga
  enligt `daysOff`. Är `from` efter `to` blir det 0. Intervallet får gå över årsskiften.
- `MINUTES_PER_WORKDAY = 480` (8 timmar).

Det här är kalenderfakta, inte skatteregler, så de får ligga i koden.

## Fliken Mål

Rubrikerna står på första raden och matchas som i de andra flikarna (`readTable`). Tomma rader hoppas över.
Bara `År` krävs som rubrik. Övriga kolumner får saknas. Då räknas värdet som inte ifyllt.

| Rubrik | Krävs | Innehåll |
|---|---|---|
| År | ja | fyra siffror |
| Intäktsmål | nej | kronor exkl. moms för hela året, större än 0 |
| Timmar per vecka | nej | timmar du vill arbeta per vecka, större än 0 och högst 80, t.ex. 35 eller 37,5 |
| Lediga dagar kvar | nej | arbetsdagar du tänker vara ledig resten av året (semester), heltal 0–260 |
| Preliminärskatt per månad | nej | den debiterade preliminärskatten per månad i kronor, 0 eller mer |
| Anteckning | nej | fri text, visas inte |

- Raden för innevarande år används. Finns flera rader med samma år gäller den längst ned.
- Ett ogiltigt värde används inte. Raden listas som "Rad N i fliken Mål: …" med felet. Övriga värden på
  raden används. Ett ogiltigt År gör att raden inte används alls.

## Beräkning (`js/core/forecast.js`)

Alla belopp i öre och all tid i minuter. `today` är ÅÅÅÅ-MM-DD och `year` är året i `today`.
`entries` är Översiktens tidposter (`DashEntry`), `invoices` raderna ur `invoice_list` och `expenseRows`
raderna från Kostnader.

### Prognos för intäkter

- Intäkten räknas på arbetsdatum och bara fram till och med today. Fakturor påverkar inte intäkten (de används
  bara för kostnaderna via `resultForYear`). Tidposter efter today räknas inte någonstans i prognosen.
- **Arbetat hittills** = värdet av årets tidposter med datum till och med today, i alla lägen (fakturerade,
  utkast och ofakturerade), räknat som `toInvoice` (per kund, månad och projekt med pris) efter att varje
  post satts till läget `unbilled`. Tidposter utan pris ger 0.
- **varav inte fakturerat** = samma beräkning men bara för poster med läget `unbilled` eller `draft`. Det är en
  underrad och räknas inte en gång till. Raden visas bara när beloppet är större än 0.
- **Resten av året:**
  - `dagar = max(0, workdays(dagen efter today, year-12-31) − ledigaDagarKvar)`, där `ledigaDagarKvar` är 0
    om det inte är ifyllt.
  - `minuterPerDag`: med Timmar per vecka i målet är det `divRound(timmarPerVecka × 60, 5)`. Annars är det
    `divRound(prissatta minuter under de fyra senaste hela veckorna före innevarande vecka, workdays(måndagen i
    den första av dem, söndagen i den sista))`. Prissatta är poster med pris. Är antalet arbetsdagar 0 blir
    `minuterPerDag` 0 (orsak `no_hours`).
  - `snittpris` (öre per timme) = `divRound(Σ minuter × pris, Σ minuter)` över årets tidposter som har pris och datum till och med today.
    Tidposter utan pris räknas inte.
  - `resten = divRound(dagar × minuterPerDag × snittpris, 60)`.
  - Finns inget snittpris (ingen tid med pris i år) blir resten 0 med orsaken `no_rate`. Är `minuterPerDag`
    0 blir resten 0 med orsaken `no_hours`. Annars är orsaken `ok`.
- **Intäkter, prognos** = arbetat hittills + resten av året.
- **Mål:** med Intäktsmål visas `divRound(prognos × 100, mål)` procent.

### Resultat och skatt

- **Kostnader** = `resultForYear(...).costOre`, samma som Kostnader i år.
- **Resultat, prognos** = intäkter, prognos − kostnader. Får vara negativt.
- **Bolagsskatt, prognos** = `divRound(max(0, resultat) × CORPORATE_TAX_PERMILLE, 1000)`, med konstanten från
  `companyMoney.js` (20,6 %).
- **Preliminärskatt:** med Preliminärskatt per månad i målet är årets debiterade preliminärskatt
  `12 × per månad`, och skillnaden = bolagsskatt, prognos − debiterad. Positiv skillnad betyder att
  prognosen ger mer skatt än det som debiteras.

### Beläggning

- `start` = datumet för årets första tidpost. Finns ingen tidpost i år finns ingen beläggning.
- `arbetat` = summan av minuter för årets tidposter från `start` till och med `today`.
- `möjligt` = `workdays(start, today) × MINUTES_PER_WORKDAY`.
- `beläggning` = `divRound(arbetat × 100, möjligt)` procent, eller ingen om `möjligt` är 0.
- **Snitt senaste 4 veckorna** = `divRound(summan av minuterna de fyra senaste hela veckorna, 4)` per vecka.
  Med Timmar per vecka i målet visas målet bredvid.

All tid räknas, inte bara fakturerad, eftersom ägaren bara rapporterar tid som är arbete åt kunder.

Funktionerna tar emot redan tolkade rader och returnerar totalerna och delarna, så att vyn kan visa varje del.

## Visning

Ett avsnitt med rubriken "Prognos och mål ÅÅÅÅ" på Översikt, direkt efter "Pengar i bolaget":

```
PROGNOS OCH MÅL 2026
Intäkter i år, prognos                    1 140 000,00 kr
  Mål 1 200 000,00 kr, 95 %
  Arbetat hittills                          450 000,00 kr
    varav inte fakturerat                    38 000,00 kr
  Resten av året                            690 000,00 kr
    146 arbetsdagar × 7 h × 900,00 kr per timme
Kostnader i år                             -160 000,00 kr
Resultat, prognos                           980 000,00 kr
Bolagsskatt, prognos                        201 880,00 kr
  20,6 % av resultatet. Debiterad preliminärskatt för året 180 000,00 kr. Prognosen är 21 880,00 kr högre än så.
Beläggning i år                                      78 %
  1 120 h av 1 436 h möjliga sedan 2026-01-05, 8 h per arbetsdag
Snitt de senaste 4 veckorna                31,5 h per vecka, mål 35 h
Prognos som räknar arbetad tid × pris på dagen arbetet gjordes. Stäm av med Eva om preliminärskatten behöver ändras.
```

- "Intäkter i år, prognos" är den stora siffran.
- Underraden till Resten av året säger hur beloppet räknats. Kommer timmarna från snittet står
  "(snitt de senaste 4 veckorna)" efter timmarna. Med orsaken `no_rate`: "Ingen tid med pris i år, så resten
  av året räknas inte." Med `no_hours`: "Ingen tid de senaste 4 veckorna och inget mål för timmar per
  vecka, så resten av året räknas inte."
- Utan Intäktsmål visas ingen målrad. Utan Preliminärskatt per månad står bara "20,6 % av resultatet."
- Utan tid i år står "Ingen tid i år ännu." i stället för beläggningen.
- Snittraden visar ", mål N h" bara när Timmar per vecka finns.
- Ett negativt resultat visas med samma varningsfärg som "Fritt att använda".

### Lägen

Avsnittet behöver kostnaderna och ritas, liksom "Pengar i bolaget", bara när Kostnader gick att läsa, med
samma rader. Kvittomappen listas inte igen. Fliken Mål läses när avsnittet ritas:

- Drive inte inställt, inte anslutet eller fel vid Kostnader: avsnittet visas inte, eftersom rutan för
  kostnader och resultat redan säger vad som saknas.
- Fliken Mål saknas: prognosen visas utan mål, med raden "Skapa fliken Mål i kalkylarket med rubrikerna År,
  Intäktsmål och Timmar per vecka för att sätta mål."
- Fliken finns men saknar rad för året: prognosen visas utan mål, med raden "Lägg till en rad för ÅÅÅÅ i
  fliken Mål för att sätta mål."
- Rubriken År saknas, eller fel vid läsningen: prognosen visas utan mål, och under den läget som i
  `driveState` (saknade rubriker, eller felet med Försök igen).
- Fel på rader listas under avsnittet.

## Data (`js/companyData.js`)

- `GOALS_TAB = 'Mål'`.
- `loadGoals(api, google)` läser fliken med samma förberedelse och samma lägen som `loadCalendar`. Ok är
  `{ status: 'ok', rows, problems }`.

## Dokumentation

- `docs/google-drive.md`: ett avsnitt "Fliken Mål" med rubrikerna och ett exempel med påhittade värden.
- README: en mening om avsnittet på Översikt.

## Utrullning utanför repot

Efter driftsättningen skapar vi fliken Mål i ägarens kalkylark med rubrikerna och tomma rader för 2026 och
2027 (bara År ifyllt), i samma stil som de andra flikarna. Ägaren skriver själv in sina mål och sin
debiterade preliminärskatt.

## Vad som lämnas åt byggaren

- Exakt CSS, inom `BRAND.md` och de klasser som "Pengar i bolaget" använder.
- Hur fel per rad formuleras, så länge raden och felet framgår.

## Tillvägagångssätt som valdes bort

- **Mål i databasen:** kräver en SQL-fil och en andra plats för data. Ägaren vill ha det i Drive.
- **Prognos från snittet per månad i fakturor:** fångar inte ofakturerad tid och blir fel tidigt på året
  och för ett nytt bolag. Tid × pris är det som blir intäkter i ett konsultbolag.
- **Lagregeln för ny preliminär deklaration i koden:** regler ändras och beror på omständigheter. Appen
  visar skillnaden och hänvisar till redovisningskonsulten.
