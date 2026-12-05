# Kostnader från Drive – design

Ägaren godkände inriktningen den 2026-12-05 ("ja kör"). Den ersätter etapp 3 (kostnader och kvitton) i 2026-12-03-zbstn-webb-design.md där de skiljer sig åt.

## Varför

Ägaren sköter sitt bolag i Google Drive. Tiden skrivs i kalkylarkets flik Dagbok. Kvitton fotas eller sparas som PDF i en Drive-mapp. Appen ska inte vara ännu ett ställe att mata in i, utan visa allt samlat: kostnader, intäkter och resultat. Det ska underlätta arbetet med bolaget.

## Mål

- Kostnaderna skrivs i en ny flik **Kostnader** i ägarens kalkylark. Appen läser fliken direkt från Drive varje gång och sparar ingen kopia.
- Appen läser kvittomappen i Drive, inklusive undermappar, och kopplar varje kvitto till sin kostnadsrad.
- En ny sida **Kostnader** (`#/kostnader`) visar kostnaderna per månad och kategori, med länk till kvittot i Drive. Den flaggar rader som behöver rättas.
- På **Översikt** tillkommer korten **Kostnader i år** och **Resultat i år**, och diagrammet **Intäkter och kostnader per månad i år**.

## Inte mål

- Inmatning eller ändring av kostnader i appen. Det görs i arket.
- Kvittolagring i appen, kvitto-zip och kvitton i säkerhetskopian. Drive är arkivet.
- Återkommande kostnader som förslag. Ägaren skriver en rad per period i arket.
- Tolkning (OCR) av kvitton.
- Automatisk läsning av fliken Dagbok. Det kommer i ett senare steg som bygger på samma Drive-anslutning.
- Att skriva något till Drive. Appen läser bara.

## Anti-mål

- En kostnad som tyst faller bort. En rad som inte går att räkna med syns i listan "Att rätta" med orsak, och kortens summor säger hur många rader som saknas.
- Resultat som visas utan kostnader. Är Drive inte ansluten visar korten och diagrammet "Anslut Drive", aldrig ett resultat som bara består av intäkter.
- En siffra utan länk till sina rader (samma regel som i Översikt).
- Drive-åtkomst som går att använda för att ändra eller radera ägarens filer.
- Ägarens kostnader, leverantörer, kvittonamn eller id:n i det publika repot. Bara påhittade data i kod, tester och dokument.

## Tillvägagångssätt

Följande vägar övervägdes:

1. **Drive som arkiv, länk i appen.** Kostnaden matas in i appen och kvittot länkas från Drive. Ger två steg per kvitto.
2. **Appen som arkiv.** Kvittot laddas upp i appen. Det byter ägarens vana och flyttar kvittona från Drive.
3. **Appen läser Drive.** Ägaren valde den här. Kostnader och kvitton matas in i Drive och appen visar dem. Det kräver Google-inloggning i appen, men samma anslutning kan senare ersätta inklistringen av Dagboken.

Inom 3 valdes att läsa direkt varje gång i stället för att föra över till databasen. Arket blir då den enda sanningen och det finns ingen synk som kan glida isär (mitt val, som ägaren godkände).

## Fliken Kostnader i kalkylarket

- Rad 1 är rubriker. Kolumnerna hittas via rubrikerna, oavsett ordning och skiftläge. Övriga kolumner ignoreras.
- Kolumner:
  - **Datum**: ett datum i arket, eller texten ÅÅÅÅ-MM-DD.
  - **Leverantör**: text.
  - **Belopp inkl. moms**: ett tal i kronor. Det är beloppet som dragits, i SEK.
  - **Momssats**: 25, 12, 6 eller 0. "25 %", "25%" och 0,25 tolkas också som 25.
  - **Moms**: valfri. Tom cell ger föreslagen moms `round(inkl × sats / (100 + sats))`, räknat i öre. En ifylld cell är exakt moms från kvittot.
  - **Kategori**: text. Startlistan Programvara, Hårdvara, Resor och Övrigt läggs som en rullista i arket, men appen godtar vilken text som helst.
  - **Kvitto**: filens namn i kvittomappen, eller en Drive-länk till filen. Tom cell betyder att kvitto saknas.
  - **Anteckning**: valfri text.
- Utländska tjänster anges i SEK med momssats 0.
- En rad där Datum, Leverantör och Belopp alla är tomma hoppas över.
- Appen läser cellernas värden utan formatering (tal som tal, datum som datumtal). Därmed spelar arkets talformat och språk ingen roll.
- **Jag lägger upp fliken** i ägarens ark med rubrikerna och rullistan när designen är godkänd. Inga rader fylls i, och fliken nämns aldrig med innehåll i repot.

## Belopp

- Pengar räknas i öre och avrundas med samma `round` som resten av appen.
- **Exkl. moms** = inkl. − moms.
- **Kostnad för en månad** = summa exkl. moms för giltiga rader daterade i månaden.
- **Intäkt för en månad** = summa exkl. moms (`amount_ex_vat_ore`) för fakturor som är utfärdade eller betalda och har fakturadatum i månaden. Kreditfakturor har negativa belopp och ingår. Utkast ingår inte. Det är grundspecens definition.
- **Resultat** = intäkter − kostnader, båda exkl. moms.

## Kontroller per rad

Varje rad får flaggor. Felen gör att raden inte räknas med. Varningarna räknas med men visas.

- **Fel:**
  - Datum saknas eller är ogiltigt.
  - Belopp saknas, är inte ett tal eller är 0.
  - Momssats saknas eller är inte 25, 12, 6 eller 0.
  - Moms är större än beloppet, eller har annat tecken än beloppet.
- **Varningar:**
  - Kvitto saknas (tom cell).
  - Kvittot finns inte i mappen (namnet eller länken hittas inte).
  - Kvittonamnet finns flera gånger i mappen. Den första träffen används och båda visas.
  - Ifylld moms skiljer sig mer än 1 kr från föreslagen moms. Det kan vara rätt, men är ofta en felskrivning.
  - Datumet ligger i framtiden.
- Negativa belopp är tillåtna och betyder en återbetalning från leverantören.

## Kvittomappen

- Appen listar alla filer i mappen och dess undermappar, till exempel den befintliga undermappen "Fixade". Filer i papperskorgen räknas inte.
- Ett kvitto kopplas till en rad om cellen Kvitto är:
  - filens namn, där skiftläge och blanksteg i början och slutet inte spelar roll, med eller utan filändelse, eller
  - en Drive-länk som innehåller filens id.
- **Kvitton utan rad:** filer i mappen som ingen rad pekar på listas på Kostnader. Mappar och Google-dokument (inte uppladdade filer) räknas inte.
- Varje kvitto visas som en länk som öppnar filen i Drive i en ny flik. Undermappens namn visas bredvid, så att ägaren ser om kvittot ligger i "Fixade".

## Drive-anslutningen

- Inloggningen sker med Googles egen inloggning för webbappar (Google Identity Services) och ett eget OAuth-klient-id. Id:t är publikt och ligger i `config.js` som `googleClientId`, bredvid Supabase-adressen.
- Behörigheterna är bara läsande: `spreadsheets.readonly` och `drive.metadata.readonly`. Appen kan inte ändra, flytta eller radera något.
- Åtkomsttoken sparas bara i `sessionStorage` och används tills den går ut (cirka en timme). Därefter visas knappen "Anslut Drive" igen. Ingen refresh-token och ingen token i databasen.
- Arket och mappen väljs i Inställningar genom att klistra in deras Drive-länkar. Appen plockar ut id:na och sparar dem i `company_settings` (nya kolumnerna `google_sheet_id` och `receipts_folder_id`, via ett nytt skript `supabase/03_drive.sql`). De finns då på alla ägarens enheter, men aldrig i repot.
- **Felmeddelanden på svenska**, med en knapp för att försöka igen:
  - Ingen anslutning: "Anslut Drive för att se kostnader."
  - Arket eller mappen är inte vald: en länk till Inställningar.
  - Fliken Kostnader saknas, eller en obligatorisk rubrik saknas (Datum, Leverantör, Belopp inkl. moms, Momssats): meddelandet namnger det som saknas.
  - Åtkomst nekad eller token utgången: "Anslut Drive igen."
  - Google svarar inte: "Det gick inte att nå Google Drive."
- **Engångsinställning hos Google (ägaren gör den, med en guide från mig):**
  1. Ett Google Cloud-projekt.
  2. Google Sheets API och Google Drive API aktiveras.
  3. OAuth-samtyckesskärm av typen External, i läget Testing, med ägaren som testanvändare.
  4. Ett OAuth-klient-id av typen Web application, med `https://zebastianolsson.github.io` som tillåten JavaScript-källa.
  - Google visar varningen "Google har inte verifierat appen" vid första godkännandet. Det är väntat för en personlig app i läget Testing.

## Sidan Kostnader (`#/kostnader`)

- Ligger i menyn efter Fakturor.
- **Filter:** månad (`m=ÅÅÅÅ-MM`, förval innevarande månad) eller helt år (`ar=ÅÅÅÅ`), och kategori (`kategori=<namn>`). Filtren står i adressen, så att Översikts länkar fungerar.
- **Summering överst:** inkl. moms, moms och exkl. moms för urvalet, och antal rader.
- **Tabell:** datum, leverantör, kategori, inkl. moms, moms, exkl. moms, kvitto (länk) och flaggor. Sorterad på datum, senaste först. Varje rad visar sitt radnummer i arket.
- **Per kategori:** summa exkl. moms per kategori för urvalet, där varje kategori länkar till filtret.
- **Att rätta:** rader med fel eller varningar, med radnummer och orsak. Visas överst när den inte är tom.
- **Kvitton utan rad:** filerna i mappen som ingen rad pekar på, med länk.
- Knappen **Läs om från Drive** hämtar arket och mappen igen.
- **Mobil:** samma tabellmönster som Översikts Per kund under 600 px.

## Översikt

- **Kort (ny rad 3):**
  - **Kostnader i år:** summa exkl. moms. Länk till `#/kostnader?ar=ÅÅÅÅ`. Finns felrader visas "N rader behöver rättas" som egen länk till Att rätta.
  - **Resultat i år:** intäkter − kostnader. Under siffran står "Intäkter X · Kostnader Y". Intäkterna länkar till Fakturor med det nya filtret `fakturaar=ÅÅÅÅ`, och kostnaderna till Kostnader för året.
- **Diagram 3: Intäkter och kostnader per månad i år.**
  - Grupperade staplar per månad, januari till och med innevarande månad, en för intäkter och en för kostnader. Resultatet står som direktetikett över varje månad. En y-axel, i kronor. Negativa intäkter (en månad med bara kreditering) går under nollinjen.
  - Färger, validerade med dataviz-validatorn mot kortytan `#FBF8F2` (alla kontroller passerar): Intäkter `#1E7F55` (samma som Fakturerad), Kostnader `#7B52A8`. De blir tokens i `tokens.css` och läggs till under "Diagramfärger" i BRAND.md.
  - Intäktsstapeln länkar till Fakturor med `fakturamanad=ÅÅÅÅ-MM`, kostnadsstapeln till `#/kostnader?m=ÅÅÅÅ-MM`.
  - Samma mönster som de befintliga diagrammen: teckenförklaring, verktygstips, `aria-label` och dold tabellvy.
- **Utan Drive-anslutning** visar de nya korten och diagrammet en ruta med "Anslut Drive för att se kostnader och resultat" och knappen. Resten av Översikt fungerar som i dag.
- Drive läses efter att databasens data visats, så att Översikt inte väntar på Google.

## Nya filter på Fakturor

- `fakturaar=ÅÅÅÅ` och `fakturamanad=ÅÅÅÅ-MM`: utfärdade och betalda fakturor och kreditfakturor med fakturadatum i perioden, alltså exakt de som räknas som intäkt. Listan visar en summeringsrad "Intäkt exkl. moms <period>: <summa>" och en länk "Visa alla fakturor". Filtren beter sig som `betald=ÅÅÅÅ`: status och kund ignoreras medan de är aktiva.

## Testning

- Ren logik i `js/core/` med `node --test`: tolkning av arkets rader (rubriker, datumtal, belopp, momssats), moms, flaggor, kvittomatchning och summor per månad, år och kategori.
- UI-tester med Playwright mot en påhittad Google (fångade anrop till Googles adresser och en påhittad inloggning), på samma sätt som den påhittade Supabase.
- Inga riktiga data i testerna.

## Mina val (efter granskningen)

- En rad med tom kategori visas som "Utan kategori".
- Finns samma kvittonamn flera gånger används den fil som kommer först sorterat på sökväg i mappen, så att valet är stabilt.
- Rader med framtida datum räknas i Kostnader i år, men diagrammet slutar vid innevarande månad. Raderna syns i Att rätta med varningen.
- Arket är ett vanligt Google-kalkylark (inte en uppladdad Excel-fil), vilket ägarens ark redan är.

## Lämnas till byggaren

- Hur inloggningsskriptet från Google laddas och kapslas, så att testerna kan ersätta det.
- Sidans exakta layout inom BRAND.md.
- Uppdelningen i uppgifter.
