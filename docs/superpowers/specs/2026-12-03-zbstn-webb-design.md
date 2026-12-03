# Zbstn – design för webbversionen

Datum: 2026-12-03
Status: godkänd av ägaren 2026-12-03

> Repot är publikt. Det här dokumentet innehåller inga riktiga kundnamn,
> priser, timmar, anteckningar eller bolagsuppgifter. Exempel använder
> påhittade värden ("Kund AB").

## Syfte

Zbstn AB är ett konsultbolag med en person och i dag en kund. Ägaren vill ha
en egen app för tidrapportering, fakturering, kostnader med kvitton, en
dashboard och export. Appen ersätter en arbetsdagbok i ren text.

Det viktigaste:

1. **Siffror som alltid stämmer.** Fakturorna skapas i appen, så varje belopp
   måste gå att lita på och spåra.
2. **Snabb inmatning.** En dag ska kunna läggas in på några sekunder.
3. **Inget att installera.** Appen öppnas i webbläsaren, var som helst, och
   datan synkas, precis som ägarens träningsapp juztmove.
4. **Efterfakturering snart.** Ägaren har flera månaders arbete som inte är
   fakturerat ännu. Import och fakturering byggs därför först.

### Varför en ny version

Etapp 1 byggdes först som en lokal .NET-app (Blazor + SQLite) i det privata
repot `Zbstn-Dashboard`. Ägaren kunde inte köra den på sin dator och tyckte
att det var för krångligt. Beslut 2026-12-03: bygg om med samma upplägg som
juztmove, alltså en statisk webbapp på GitHub Pages med data och inloggning i
Supabase. Ägaren har ingen Azure.

Det gamla repot är privat referens. Domänreglerna och testfallen därifrån
gäller fortfarande och ska porteras. Kod, testdata och texter får aldrig
kopieras ordagrant hit, eftersom de innehåller riktiga uppgifter (se
Ramar).

## Mål

- Tidrapportering per dag, kund och projekt, med anteckningar i punktform.
- Import av den befintliga textdagboken, med förhandsgranskning och
  flaggning av misstänkta fel.
- Summeringar per dag, vecka, månad och kund, och snitt per arbetsdag.
- Fakturor per kund och period, med status utkast, utfärdad eller betald och
  ett förfallodatum. Appen skapar själva fakturan som PDF med de uppgifter
  momslagen kräver. Ägaren skickar den själv.
- Kostnader med kvitton (bild eller PDF) och återkommande kostnader.
- Dashboard med timmar, ofakturerat, obetalt, betalt, intäkter mot kostnader
  och resultat.
- Export till Excel/CSV för den som sköter bokföringen.
- Fungerar i webbläsaren på dator och mobil, utan installation.

## Icke-mål

- Skicka fakturor (e-post, e-faktura, Peppol). Ägaren skickar PDF:en själv.
- Ersätta bokföringen (verifikationer, momsdeklaration, bokslut).
- Bankkoppling. Betalningar markeras manuellt.
- Påminnelser och dröjsmålsränta.
- Flera användare, roller eller delning. Det finns bara ett konto, ägarens.
- Vidarefakturering av kostnader. Fakturor består bara av tid.
- Valutahantering. Utländska kostnader anges i SEK, så som de dragits.
- OCR eller tolkning av kvitton.
- Fungera utan nät (offline). Appen kräver uppkoppling.

## Anti-mål (misslyckat även om det "fungerar")

- En utfärdad faktura ändras i efterhand, eller ett fakturanummer används
  två gånger eller hoppas över.
- Någon annan än ägaren kan läsa eller ändra datan.
- Riktiga kunduppgifter, belopp eller anteckningar hamnar i det publika
  repot.
- En siffra på dashboarden som inte går att klicka sig ned till de poster
  den räknats fram ur.
- Att lägga in en dag kräver flera sidbyten eller fler än ett formulär.
- Data går förlorad utan att det finns en kopia ägaren själv kan ladda ned.

## Ramar

- **Publikt repo.** Riktiga kundnamn, priser, timmar, anteckningar, fakturor,
  orgnr, adresser, bankuppgifter och e-postadresser får aldrig finnas i kod,
  tester, dokument eller commit-meddelanden. De finns bara i Supabase.
- Supabase-URL och den publika nyckeln (publishable) får ligga i
  `config.js`. Den hemliga nyckeln får aldrig finnas i repot eller i appen.
- Gränssnittet är på svenska. Belopp visas som `42 500,00 kr`, timmar som
  `7,5 h` och datum som `ÅÅÅÅ-MM-DD`. Formateringen beror inte på
  webbläsarens språkinställning. Veckor räknas enligt ISO 8601 och börjar
  på måndag.
- Pengar räknas i öre och tid i minuter, alltid som heltal.
- Utgående moms är 25 %. Standardtimpriset sätts i appen, inte i koden.
- Utseendet följer `BRAND.md` och `css/tokens.css`.
- Alla beräkningar har automatiska tester.
- Supabase gratisnivå. Ett gratisprojekt pausas efter en vecka utan
  aktivitet och kan väckas igen från Supabase. Datan finns kvar.

## Beslut från ägaren

Från 2026-12-03 och gäller fortfarande:

1. **Intäkter** räknas på **fakturadatum**. Arbetad men ofakturerad tid visas
   som en egen siffra.
2. **Inga tidigare fakturor.** All importerad tid blir ofakturerad.
3. **Fakturor skapas av appen**, med fakturanummer i en obruten serie.
4. **Återkommande kostnader** visas som förslag som ägaren bekräftar.
5. **Timpris** sätts per kund och kan ersättas per projekt. Priset **fryses
   på fakturan**.
6. **Webbapp på GitHub Pages + Supabase**, publikt repo `ZebastianOlsson/Zbstn`,
   egen Supabase-organisation och eget projekt. Adress:
   https://zebastianolsson.github.io/Zbstn/

## Approaches

Ägaren har valt GitHub Pages + Supabase. Inom det har jag övervägt tre sätt
att bygga själva appen:

| | Upplägg | För | Emot |
|---|---|---|---|
| A | Som juztmove: en stor HTML-fil som ett Python-skript bygger, allt i samma fil | Beprövat hos ägaren | Logiken är svår att testa fristående. En fil med tusentals rader blir svår att granska, och fakturering kräver noggranna tester. |
| **B (vald)** | **Vanliga JS-moduler utan byggsteg.** `index.html` laddar `js/app.js`, och beräkningarna ligger i egna filer under `js/core/` | Inget byggsteg: det som ligger i repot är det som körs. Beräkningarna testas direkt med Node, utan webbläsare. Små filer går att granska. | Några bibliotek (PDF, zip, Excel) måste läggas i repot som färdiga filer i stället för att installeras. |
| C | Ramverk (React/Vite) med byggsteg i GitHub Actions | Bekvämt för stora gränssnitt | Byggkedja, npm-beroenden och en deploy som kan gå sönder. Rakt emot "inget krångel". |

**Val: B** (mitt val). Arbetssättet blir som i juztmove, med commit till
`main` och publicering inom någon minut, men utan byggsteg och med
beräkningar som går att testa.

## Arkitektur

```
index.html            Skal: inloggning och appens ram. Laddar config.js och js/app.js.
config.js             Supabase-URL och publik nyckel.
css/tokens.css        Grafisk profil (finns). css/app.css för appens layout.
js/app.js             Start, inloggning och routing (#/tid, #/fakturor/12 …).
js/api.js             Tunn klient mot Supabase: auth, tabeller (REST), RPC och lagring.
js/core/*.js          Rena funktioner: format, tid, veckor, punktlistor, dagboksparser,
                      importvalidering, fakturabelopp, kostnadsmoms, dashboardsiffror.
                      Inget DOM, inget nät. Körs både i webbläsaren och i Node.
js/views/*.js         En fil per sida.
js/pdf/*.js           Fakturans PDF.
vendor/               Färdiga biblioteksfiler (MIT/OFL) med version i filnamnet.
fonts/                Typsnittsfiler för PDF:en.
supabase/NN_*.sql     Databasen: tabeller, regler, funktioner. Körs i SQL Editor.
tests/core/*.test.js  Enhetstester för js/core, körs med `node --test`.
tests/db/*.test.js    Tester av databasfunktionerna mot en lokal Postgres.
tests/ui/*.test.js    Webbläsartester med Playwright och påhittad Supabase.
```

- **Supabase anropas med `fetch`**, som i juztmove. Det behövs inget
  supabase-js-bibliotek (mitt val).
- **Routing med `#`** i adressen, eftersom GitHub Pages inte kan skicka
  okända sökvägar till appen.
- **Tester:** `node --test tests/core` för beräkningarna. Databastesterna
  kör SQL-filerna mot en lokal Postgres 16 (finns i utvecklingsmiljön) med
  en påhittad `auth.uid()`. UI-testerna körs med Playwright mot en lokal
  server och en låtsad Supabase, som i juztmove.
- **Ingen service worker** (mitt val). Annars kan en gammal version av
  appen ligga kvar i webbläsaren efter en uppdatering. Appen kan läggas på
  hemskärmen ändå.

## Inloggning och säkerhet

- Inloggning med e-post och lösenord i Supabase Auth.
- Ägaren skapar sitt konto i Supabase (Authentication → Users → Add user).
  Därefter **stängs nya registreringar av** (Allow new users to sign up: av).
  Appen har ingen registreringssida.
- **Varje tabell har kolumnen `owner_id`** (standard `auth.uid()`) och RLS-regler
  som bara släpper igenom rader där `owner_id = auth.uid()`. Även om någon
  annan skulle få ett konto ser hen ingenting.
- Behörigheter ges uttryckligen per tabell och funktion till rollen
  `authenticated` (automatisk åtkomst är avslagen i projektet). Rollen `anon`
  får ingenting.
- Filer (kvitton, faktura-PDF:er) ligger i privata lagringsfickor (buckets) med
  regler på sökvägen `<owner_id>/…`. De visas via tidsbegränsade länkar.
- Fakturatabellerna och tidposternas fakturakoppling kan appen bara läsa.
  Alla ändringar görs av funktioner i databasen som körs med egen behörighet
  (`security definer`) och som själva kontrollerar att raden tillhör den
  inloggade. Det gör att appen inte kan kringgå reglerna genom att skriva
  direkt i tabellerna. Övriga tabeller skriver appen direkt, under
  RLS-reglerna.

## Databasen är vakten

Webbläsaren kan inte köra en transaktion över flera anrop. Därför gäller:

- **Allt som ändrar mer än en rad och måste hålla ihop är en funktion i
  databasen (RPC):** spara import, skapa utkast, lägga till och ta bort tid
  på ett utkast, ta bort utkast, utfärda, kreditera, markera betald eller
  ångra betald, och bekräfta en återkommande kostnad.
- **Reglerna som skyddar fakturorna ligger i databasen** som villkor och
  triggers, inte bara i appen. Om appen har en bugg vägrar databasen ändå.
  - En tidpost på en utfärdad eller betald faktura går inte att ändra eller
    ta bort.
  - En utfärdad faktura och dess rader går inte att ändra eller ta bort.
    Undantag: status betald med betaldatum, ångra betald, och att koppla
    PDF:en en gång.
  - Fakturanummer är unikt per ägare.
- **Radbeloppet räknas i databasen** som en genererad kolumn:
  `round(minuter × timpris_öre / 60)`. Postgres avrundar `numeric` bort från
  noll vid exakt 0,5, vilket är samma regel som tidigare.
- **Vid utfärdande räknar databasen om fakturans summor** från raderna (exkl.
  moms, moms, öresutjämning och totalt) och sparar dem. Samma regler finns i
  `js/core` för förhandsvisning och dashboard. Gemensamma testfall i
  `tests/vectors/*.json` körs mot både JS och SQL, så att de alltid ger
  samma svar.

## Beräkningsregler

Reglerna är kontraktet för testerna. De är oförändrade från den godkända
designen, utom där det står annat.

- **Tid** lagras i minuter. Timmar matas in med komma eller punkt (`7`,
  `7,5`, `7.25`) och avrundas till hel minut. Visningen är `7,5 h`, med högst
  två decimaler.
- **Radbelopp:** `round(minuter × timpris_öre / 60)`, till hela ören. Exakt
  0,5 avrundas bort från noll.
- **Faktura exkl. moms** är summan av radbeloppen.
- **Moms** är `round(exkl × 25 / 100)` på fakturans totalsumma, inte per rad.
- **Öresutjämning:** totalen inkl. moms avrundas till hela kronor, och
  skillnaden visas som en egen rad.
- **Kostnad:** belopp inkl. moms och momssats (25, 12, 6 eller 0 %).
  Föreslagen moms är `round(inkl × sats / (100 + sats))` och kan skrivas
  över med exakt moms från kvittot. Exkl. moms = inkl. − moms.
- **Intäkt för en månad:** summa exkl. moms för fakturor som är utfärdade
  eller betalda och har fakturadatum i månaden. Kreditfakturor har negativa
  belopp och ingår.
- **Kostnad för en månad:** summa exkl. moms för kostnader daterade i
  månaden.
- **Resultat** = intäkter − kostnader (exkl. moms).
- **Ofakturerat** är värdet exkl. moms av tid som inte ligger på en utfärdad
  faktura. Tid utan faktura räknas med projektets eller kundens nuvarande
  timpris, och tid på ett utkast med utkastets belopp. Utkastens del visas
  som en delrad.
- **Fakturerat men obetalt:** summa inkl. moms för utfärdade fakturor som
  inte är krediterade. Kreditfakturor ingår inte.
- **Att återbetala:** summa inkl. moms för kreditfakturor på betalda
  fakturor som inte är markerade återbetalda.
- **Betalt i år:** summa inkl. moms för fakturor med betaldatum i år, minus
  återbetalningar med återbetalningsdatum i år.
- **Snitt per arbetsdag** = timmar / antal dagar med tid i perioden.
- **Veckor** räknas enligt ISO 8601. I månadssumman räknas bara de dagar som
  ligger i månaden.
- **Jämförelser:** "denna vecka" jämförs med förra veckan till och med samma
  veckodag. Månader jämförs på samma sätt.

## Datamodell (Postgres)

Alla tabeller har `id`, `owner_id uuid not null default auth.uid()`,
`created_at` och `updated_at`. Namnen är på engelska i databasen och på
svenska i gränssnittet.

```
company_settings  en rad per ägare: name, org_number, vat_number, address, seat,
                  f_tax_approved, email, phone?, bank_name?, clearing_number?,
                  account_number?, bankgiro?, iban?, bic?, invoice_footer?,
                  next_invoice_number (std 1), default_hourly_rate_ore
customers         name, org_number?, vat_number?, address?, reference?, email?,
                  hourly_rate_ore, payment_terms_days (std 30), is_active
projects          customer_id, name, hourly_rate_ore? (null = kundens), is_active
                  – en ny kund får projektet "Löpande"
time_entries      date, project_id, minutes, notes (en punkt per rad, indrag = underpunkt),
                  invoice_id?, import_batch_id?
import_batches    imported_at, source_text, entry_count
invoices          customer_id, number? (sätts vid utfärdande), period_from, period_to,
                  invoice_date?, due_date? (null för kreditfakturor),
                  status (draft|issued|paid), issued_at?, paid_date?,
                  vat_rate_percent (25), amount_ex_vat_ore, vat_ore, rounding_ore,
                  total_ore, credits_invoice_id?, include_specification, note?,
                  refunded_date? (bara kreditfaktura på betald faktura),
                  pdf_path?, customer_snapshot (jsonb: namn, adress, orgnr, momsnr, referens)
invoice_lines     invoice_id, project_id, description, minutes, hourly_rate_ore,
                  amount_ore (genererad)
invoice_specification invoice_id, time_entry_id?, date, project_name, minutes, notes
                  – kopia som skapas vid utfärdande och aldrig ändras
expense_categories name, sort_order – startvärden: Programvara, Hårdvara, Resor, Övrigt
expenses          date, supplier, amount_incl_vat_ore, vat_rate_percent, vat_ore,
                  category_id, note?, recurring_expense_id?, recurring_period_start?
receipts          expense_id, file_name, content_type, size_bytes, storage_path
recurring_expenses supplier, category_id, amount_incl_vat_ore, vat_rate_percent,
                  interval (monthly|yearly), day_of_month, start_date, end_date?,
                  is_active, note?
recurring_skips   recurring_expense_id, period_start
```

**Integritetsregler (testas i databasen):**

- En tidpost hör till högst en faktura.
- Tidposter på en utfärdad eller betald faktura kan inte ändras eller tas
  bort.
- En faktura sparar sina rader och belopp. Ett nytt timpris ändrar aldrig en
  befintlig faktura.
- **Ett utkast är aldrig fryst.** Dess rader byggs alltid om från dess
  tidposter med nuvarande timpris, så fort något ändras: tid läggs till eller
  tas bort, en tidpost på utkastet ändras (timmar, projekt), eller ett pris
  ändras på kunden eller projektet. Flyttas en tidpost till ett datum utanför
  utkastets period tas den bort från utkastet. Raderna grupperas per projekt
  och timpris. **Ändrat från tidigare:** timpriset kan inte redigeras direkt
  på en utkastrad, utan bara på projektet eller kunden. Det ger en enda källa
  till priset, och utkastets summa stämmer alltid med dess dagar (mitt val).
- **Utfärda fryser allt.** Funktionen bygger raderna en sista gång, sparar
  summorna och kopierar specifikationen (datum, minuter och anteckningar per
  tidpost) till tabellen `invoice_specification`. Fakturans sida, PDF:en och
  dashboardens spårning läser därefter bara de frysta raderna och
  specifikationen, aldrig tidposterna. En kreditfaktura som frigör tiden
  ändrar därför ingenting på originalet (mitt val).
- När ett utkast tas bort frigörs dess tidposter.
- **Fakturanummer** sätts vid utfärdande, i en obruten serie med startvärde i
  inställningarna. Funktionen låser inställningsraden (`for update`), tar
  utkastet bara om det fortfarande är ett utkast och höjer räknaren i samma
  transaktion. Två samtidiga försök ger ett nummer och ett felmeddelande
  ("Fakturan är redan utfärdad."), aldrig två nummer eller ett hål.
- **Utfärda kräver** bolagets namn, adress, orgnr, säte, momsnummer,
  bekräftad F-skatt och betalningsuppgifter (kontonummer med clearing,
  bankgiro eller IBAN), samt kundens namn och adress. E-post krävs inte.
  Felet listar vad som saknas.
- **Fakturadatum** får inte vara tidigare än det senaste fakturadatumet
  bland numrerade fakturor, inklusive kreditfakturor. Felmeddelandet anger
  det datumet. (Ägarens beslut 2026-12-03.)
- Kunduppgifterna sparas på fakturan (`customer_snapshot`) när den utfärdas.
  En utfärdad faktura visar alltid ögonblicksbilden, och ett utkast visar
  kundens nuvarande uppgifter.
- **En utfärdad faktura** ändras eller tas aldrig bort. Fel rättas med en
  **kreditfaktura** för hela beloppet: negativa belopp, eget nummer, ingen
  förfallodag och inga betalningsuppgifter, och texten "Kreditfaktura för
  faktura nr N". Den frigör tidposterna.
- En krediterad faktura kan inte markeras betald. En betald faktura kan
  krediteras.
- **Kreditfaktura och pengar (mitt val):**
  - Krediteras en obetald faktura tar original och kreditfaktura ut varandra.
    Ingen av dem räknas som obetald.
  - Krediteras en betald faktura är kreditfakturan *att återbetala* tills
    ägaren markerar den återbetald med ett datum. Den visas som en egen rad på
    dashboarden, och återbetalningen dras av från "Betalt i år" det året.
  - Intäkten (exkl. moms) räknas i båda fallen på fakturadatum, som tidigare.
- Betald kräver betaldatum och går att ångra.
- Förfallen är ingen sparad status. Den visas när en utfärdad faktura har
  passerat förfallodatum.

## Sidor

Navigeringen ligger i en list på skogsgrön yta med loggan överst. Den ligger
till vänster på dator och längst ned på mobil.

| Sida | Innehåll | Etapp |
|---|---|---|
| Inloggning | E-post och lösenord | 1 |
| `#/tid` | Snabbinmatning överst och en månadslista per vecka med summor. Filter på kund och månad | 1 |
| `#/tid/import` | Klistra in dagbok, förhandsgranska och spara | 1 |
| `#/kunder` | Kunder och projekt, timpriser, betalvillkor och adressuppgifter | 1 |
| `#/installningar` | Bolagets uppgifter, bankuppgifter, nästa fakturanummer, standardtimpris, säkerhetskopia | 1–2 |
| `#/fakturor` | Lista med status, belopp och förfallodatum. Filter på status och kund | 2 |
| `#/fakturor/ny` | Välj kund och period, och se ofakturerad tid att ta med | 2 |
| `#/fakturor/<id>` | Rader, summor och specifikation, knappar för status, och PDF | 2 |
| `#/kostnader` | Snabbinmatning med kvitto, lista per månad och förslag på återkommande | 3 |
| `#/kostnader/aterkommande` | Mallar för återkommande kostnader | 3 |
| `#/` | Dashboard (fram till etapp 4 går man direkt till `#/tid`) | 4 |
| `#/export` | Välj typ, period och kund, och få CSV, Excel eller kvitton som zip | 4 |

### Tidrapport (`#/tid`), skiss

```
┌───────────────────────────────────────────────────────────────────┐
│ Datum [2026-12-03]  Projekt [Kund AB – Löpande ▾]  Timmar [7,5]   │
│ Anteckningar (en punkt per rad)                                   │
│ ┌───────────────────────────────────────────────────────────────┐ │
│ │ genomgång av kravlista                                        │ │
│ │ möte med beställaren                                          │ │
│ └───────────────────────────────────────────────────────────────┘ │
│                                  [Spara dag]  (Ctrl+Enter)        │
├───────────────────────────────────────────────────────────────────┤
│ December 2026 ◂ ▸    Kund [Alla ▾]   120 h · 16 dagar · snitt 7,5 │
│ V. 49                                                     15,5 h  │
│   2026-12-03  Kund AB   7,5 h  genomgång av kravlista, …  Ej fakt.│
│   2026-12-02  Kund AB   8 h    …                                  │
└───────────────────────────────────────────────────────────────────┘
```

- Datumet är förvalt till idag och projektet till det senast använda. Fokus
  hamnar i timfältet.
- Finns det redan en post för samma datum och projekt visas en varning med
  valen *lägg ihop* eller *spara separat*.
- Klick på en rad öppnar redigering direkt på raden. En låst rad länkar
  till sin faktura ("Faktura N"), och en rad på ett utkast länkar till
  utkastet.
- Knappar som sparar är spärrade medan de sparar, så att ett dubbelklick inte
  ger dubbla poster.

## Import av dagbok

Formatet och reglerna är desamma som i den godkända designen och etapp 1 i
.NET. Exempel med påhittad text:

```
Kund AB Dagbok November (Ej Fakturerad)
2026-11-25
7h
- genomgång av kravlista
- byggde exportfunktion
    - underpunkt med indrag
- möte med beställaren (2h)

2026-11-26
...
```

- **Månadsrubrik:** `<Kund> Dagbok <månad>`, eventuellt följt av
  `(Fakturerad)` eller `(Ej Fakturerad)`. Rubriken saknar årtal. Inledande
  blanksteg tolereras och skiftläget spelar ingen roll. Kundnamnet matchas
  mot kunderna, och finns ingen sådan kund erbjuds förhandsgranskningen att
  skapa den.
- **Status i rubriken** läses men påverkar inget. "(Fakturerad)" ger en
  varning.
- **Årtal** finns bara på datumraderna. En sektions år är det år som flest av
  dess datum har.
- **Timmar:** bara raden direkt efter datumet räknas (`4h`, `4 h`, `4,5h`,
  `4.5h`). Tid i punkttexten, till exempel "(2h)", räknas aldrig.
- **Anteckningar:** rader som börjar med `-`, `•` eller `*`. Underpunkter
  behåller sin nivå. En rad utan punkttecken efter punkterna läggs till i
  föregående punkt och flaggas som info.
- Tomma rader skiljer dagarna åt. Inget kastas tyst.

**Förhandsgranskning:** en tabell per månad med kolumnerna *ta med*, datum,
timmar, anteckningar och flaggor. Datum och timmar kan redigeras i
tabellen. Kund och projekt väljs per månad.

**Flaggor** (samma som etapp 1):

- *Fel* (raden kan inte sparas förrän den rättats): ogiltigt datum, eller
  timmar som saknas eller inte kan tolkas.
- *Varning, förvald att inte tas med:* dubblett i texten, eller redan sparad
  (samma datum och projekt).
- *Varning, förvald att tas med:*
  - årtalet avviker från sektionens år
  - månaden avviker från rubriken
  - datumet ligger i framtiden
  - datumet bryter ordningen (ingår inte i den längsta stigande följden)
  - timmar över 14
  - timmar står på datumraden
  - datumraden har text efter datumet
  - en rad ser ut som ett datum eller timmar men går inte att tolka
- *Info:* lördag eller söndag.

**Spara:** en databasfunktion sparar importbatchen (med hela texten) och alla
valda tidposter i samma transaktion.

## Fakturering

1. **Skapa utkast:** välj kund och period (förval: förra månaden). All
   ofakturerad tid i perioden visas och är förvald.
2. **Utkastet** visar rader, exkl. moms, moms, öresutjämning och att betala,
   följt av specifikationen per dag. Tid kan läggas till eller tas bort. En
   PDF-förhandsvisning har texten "UTKAST".
3. **Utfärda:** ange fakturadatum (förval: idag) och förfallodatum (förval:
   fakturadatum + betalvillkor). Databasen sätter numret, räknar om summorna,
   sparar kunduppgifterna och låser allt. Därefter skapar appen PDF:en,
   laddar upp den och kopplar den till fakturan. Ägaren laddar ned PDF:en och
   mejlar den själv.
4. **Om uppladdningen misslyckas** är fakturan ändå utfärdad, och sidan visar
   knappen *Skapa PDF*. Eftersom allt på fakturan är fryst blir PDF:en
   likadan när den skapas igen.
5. **Markera betald:** ange betaldatum (förval: idag).
6. **Kreditera:** skapar en kreditfaktura för hela beloppet och frigör
   tiden.

### Fakturans innehåll (PDF)

Underlaget är momslagen (2023:200) 17 kap. och Skatteverkets lista över
vad en fullständig faktura ska innehålla. Listan stäms av mot Skatteverkets
sida innan etapp 2 byggs.

- Rubriken "Faktura", eller "Kreditfaktura" med originalets nummer.
- Fakturadatum och unikt löpnummer.
- Säljarens namn, adress, orgnr, säte, momsregistreringsnummer och "Godkänd
  för F-skatt".
- Köparens namn och adress, momsregistreringsnummer om det finns, och "Er
  referens".
- Tjänstens art och mängd per rad (till exempel "Konsulttjänster november
  2026, Kund AB – Löpande"), timmar och à-pris.
- Perioden då tjänsten utförts.
- Exkl. moms, momssats, moms, öresutjämning och att betala.
- Förfallodatum, betalningsvillkor och betalningsuppgifter, med
  fakturanumret som referens. Kreditfakturor saknar dessa.
- **Specifikation** från sidan 2: anteckningarna per dag med datum och
  timmar. Den kan slås av per faktura och är på som förval.
- Utseendet är återhållsamt, svart på vitt, med loggan i sidhuvudet.

**Teknik (mitt val):** PDF:en skapas i webbläsaren med `pdf-lib` (MIT) och
`@pdf-lib/fontkit`, med typsnittsfilerna från profilen inbäddade (Work Sans
för text, Fraunces för loggans ordmärke och rubriken; båda OFL). Samma indata
ger samma PDF. Den sparas i den privata lagringsfickan `fakturor` som
`<owner_id>/<nummer>.pdf` och kan inte skrivas över. Det finns ingen separat
utskriftsvy, utan PDF:en är utskriften.

## Kostnader och kvitton

- **Snabbinmatning:** datum, leverantör, belopp inkl. moms, momssats, moms
  (förifylld), kategori, anteckning och kvitto. Kvittot kan dras och släppas
  eller väljas, och mobilen kan ta ett foto direkt. Tillåtna format är JPG,
  PNG, WebP, HEIC och PDF, högst 10 MB.
- **Kvitton** sparas i den privata lagringsfickan `kvitton`. Bilder och PDF
  visas i appen. HEIC kan bara laddas ned.
- **Leverantörsfältet** föreslår tidigare leverantörer, med deras kategori och
  momssats.
- **Återkommande kostnader:** varje period från startdatum till idag som
  saknar en kostnad visas som ett förslag, med valen *bekräfta* (förifyllt
  formulär) eller *hoppa över*.
- **Utländska tjänster** anges i SEK med 0 % moms.

## Dashboard (`#/`)

- **Kort:**
  - timmar denna vecka och månad, jämfört med föregående period
  - ofakturerat
  - fakturerat men obetalt, med förfallna markerade
  - betalt i år
  - resultat i år
- **Diagram:** timmar per vecka för de senaste 26 veckorna, och intäkter mot
  kostnader per månad i år, med resultatet.
- **Spårbarhet:** varje kort och stapel länkar till posterna den bygger på.
- **Notis** om återkommande kostnader att bekräfta.

## Export och säkerhetskopia

- **Säkerhetskopia (etapp 1):** filen innehåller alla kolumner och id:n, så
  att den kan läsas tillbaka till ett tomt projekt med samma fakturanummer.
  Själva återläsningen byggs först om den behövs (mitt val). En knapp i inställningarna laddar ned all data
  som en JSON-fil. Från etapp 3 laddas den ned som en zip med kvitton och
  faktura-PDF:er. Appen påminner om det är mer än 30 dagar sedan senaste
  kopian. Supabases gratisnivå har ingen automatisk säkerhetskopia som
  ägaren kan hämta själv. Det här är mitt val.
- **Tidposter** för vald period, kund och status som CSV eller Excel.
- **Fakturaunderlag** per faktura eller period. Excel får två flikar:
  sammanfattning och specifikation.
- **Kostnader** för en period som CSV eller Excel, och kvitton som zip med
  filnamnen `ÅÅÅÅ-MM-DD_leverantör_belopp.ext`.
- CSV skrivs med semikolon, UTF-8 med BOM och decimalkomma. Excel-filen
  skapas i webbläsaren med ett MIT-bibliotek som ligger i `vendor/` (byggaren
  väljer vilket). Zip skapas på samma sätt.

## Driftsättning och arbetssätt

- **Kod:** commit till `main`. GitHub Pages publicerar inom någon minut.
  Ägaren behöver aldrig köra något på sin dator.
- **Databas:** varje etapp har en SQL-fil i `supabase/` som tål att köras
  flera gånger. Ägaren klistrar in den i Supabase SQL Editor och trycker Run,
  med en kort guide i chatten. Ändringar läggs alltid till i nya filer och
  tar aldrig bort data.
- **Före varje push:** core-, databas- och UI-testerna är gröna, och i
  webbläsaren finns inga JS-fel.

## Etapper

Varje etapp slutar med att ägaren testar på riktigt. Etapp 1 och 2 byggs i
direkt följd, eftersom efterfaktureringen är det första målet.

1. **Grund, tid och import.**
   - Inloggning, layout enligt profilen och navigering.
   - SQL för grundtabeller, RLS och integritetsregler.
   - Kunder och projekt, och `#/tid` med snabbinmatning och summeringar.
   - Import av dagboken.
   - Säkerhetskopia som JSON.
   - Portering av beräkningarna och deras tester från etapp 1 i .NET.
2. **Fakturering.**
   - Bolagsinställningar och kunduppgifter.
   - Utkast, utfärda, betald och kreditera, med nummerserie och låsning i
     databasen.
   - Fakturans PDF med specifikation.
   - Tester av belopp (JS och SQL) och av integritetsreglerna i databasen.
3. **Kostnader och kvitton.** Kostnader, kategorier, kvitton och återkommande
   kostnader, och säkerhetskopia med filer.
4. **Dashboard och export.** Nyckeltal, diagram, CSV, Excel och kvitto-zip.

## Plan

En implementeringsplan täcker etapp 1 och 2 tillsammans, eftersom de byggs i
direkt följd. Etapp 3 och 4 får egna planer senare.

## Öppna frågor till ägaren (stoppar inte etapp 1)

- Fakturans innehåll stäms av med den som sköter bokföringen innan första
  riktiga fakturan.

## Lämnat åt byggaren

- Uppdelning i moduler och vyer, CSS utöver `tokens.css`, namn på filer och
  funktioner.
- Utformning av tabeller, tomma lägen och felmeddelanden, på svenska i
  profilens ton.
- Tangentbordsgenvägar utöver Ctrl+Enter.
- Exakt utseende på diagrammen, inom profilen.
- Val av bibliotek för Excel och zip, med MIT-licens eller liknande, sparade i
  `vendor/`.
- Hur databastesterna låtsas vara inloggade, till exempel med en egen
  `auth.uid()` i testdatabasen.
