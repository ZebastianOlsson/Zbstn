# Google Drive: engångsinställning

Appen läser kostnaderna i kalkylarkets flik **Kostnader**, dagboken i fliken **Dagbok** och kvittona i kvittomappen direkt från din Google Drive. För det behöver appen ett eget inloggnings-id hos Google (ett OAuth-klient-id). Du gör inställningen en gång. Den tar ungefär tio minuter.

Appen läser kalkylarket och kvittomappen, och kan skapa nya filer i de mappar du väljer (se avsnittet "Spara fakturor och säkerhetskopior i Drive" nedan). Appens kod ändrar eller raderar aldrig något som redan finns i din Drive. Behörigheterna är:

- `https://www.googleapis.com/auth/spreadsheets.readonly`: läsa kalkylark.
- `https://www.googleapis.com/auth/drive.metadata.readonly`: se namn och länkar för filerna i Drive, inte deras innehåll.
- `https://www.googleapis.com/auth/drive.file`: komma åt de mappar du väljer i appen och filer som appen själv skapar. Appen använder den bara för att skapa nya filer. Den läggs till i steg 3 i avsnittet om att spara i Drive.

## 1. Skapa ett projekt

1. Öppna [Google Cloud Console](https://console.cloud.google.com/) och logga in med det Google-konto som äger kalkylarket och kvittomappen.
2. Välj projektväljaren högst upp och sedan **New project**.
3. Ge projektet ett namn, till exempel `Zbstn`, och välj **Create**. Se till att det nya projektet är valt innan du går vidare.

## 2. Aktivera de två API:erna

1. Gå till **APIs & Services → Library**.
2. Sök på **Google Sheets API**, öppna det och välj **Enable**.
3. Gör likadant med **Google Drive API**.

## 3. Ställ in samtyckesskärmen

Samtyckesskärmen är rutan där Google frågar om appen får läsa dina filer.

1. Gå till **APIs & Services → OAuth consent screen** (i nyare versioner **Google Auth Platform → Branding**).
2. Välj användartypen **External**.
3. Fyll i appens namn, till exempel `Zbstn`, och din e-postadress som kontaktadress. Övriga fält kan vara tomma.
4. Låt appen ligga kvar i läget **Testing**. Publicera den inte.
5. Under **Test users** (eller **Audience**) lägger du till ditt eget Google-konto som testanvändare. Bara testanvändare kan logga in.

## 4. Skapa klient-id:t

1. Gå till **APIs & Services → Credentials** (eller **Google Auth Platform → Clients**).
2. Välj **Create credentials → OAuth client ID**.
3. Välj typen **Web application** och ge den ett namn, till exempel `Zbstn webb`.
4. Under **Authorized JavaScript origins** lägger du till `https://zebastianolsson.github.io`. Ingen sökväg och inget snedstreck på slutet.
5. Lämna **Authorized redirect URIs** tomt och välj **Create**.
6. Kopiera **Client ID**. Det slutar på `.apps.googleusercontent.com`. Klienthemligheten (client secret) behövs inte och ska aldrig ligga i repot.

## 5. Klistra in klient-id:t i appen

Klient-id:t är publikt och ger ingen åtkomst i sig. Det ligger i `config.js` i repot, bredvid Supabase-adressen:

```js
googleClientId: "<ditt klient-id>.apps.googleusercontent.com"
```

När ändringen är publicerad visar Inställningar knappen **Anslut Drive** i stället för "Google-inloggningen är inte inställd än".

## 6. Välj kalkylarket och kvittomappen

1. Öppna **Inställningar** i appen.
2. Under **Google Drive** klistrar du in länken till kalkylarket (adressen när arket är öppet) och länken till kvittomappen (adressen när mappen är öppen i Drive). Välj **Spara**.
3. Appen sparar bara arkets och mappens id i databasen, aldrig i repot.

## 7. Första anslutningen

1. Välj **Anslut Drive**. Googles inloggningsfönster öppnas.
2. Första gången visar Google varningen **"Google har inte verifierat appen"** (Google hasn't verified this app). Det är väntat för en personlig app i läget Testing. Välj **Fortsätt** (Continue) för att gå vidare.
3. Godkänn alla tre behörigheterna: läsa kalkylark, se filerna i Drive och skapa filer i mapparna du väljer. Kryssa i alla rutor om Google frågar per behörighet.

Anslutningen gäller i ungefär en timme och bara i den fliken. Därefter visar appen **Anslut Drive** igen. Appen sparar ingen inloggning hos Google mellan gångerna.

## Dagboken i fliken Dagbok

Importsidans knapp **Hämta från Dagbok** läser fliken **Dagbok** i samma kalkylark som kostnaderna. Översikt visar en länk när fliken har dagar som appen saknar.

- Rubrikerna står på första raden. **Datum**, **Kund** och **Timmar** måste finnas. **Anteckningar** och **Status** är valfria, och övriga kolumner ignoreras.
- Appen skriver aldrig i arket. Den läser fliken och jämför med tiden i appen, och inget importeras förrän du väljer det i Import.
- En dag räknas som redan i appen när appen har tid samma datum för en kund med samma namn. Kundnamn jämförs utan hänsyn till stora och små bokstäver och utan mellanslag före och efter namnet.
- Rader utan datum, rader utan kund och rader med Status Fakturerad som appen inte har räknas som nya dagar. De visas i förhandsgranskningen med en varning och är inte förkryssade från början.

Exempel på de första raderna:

| Datum | Kund | Timmar | Anteckningar | Status |
| --- | --- | --- | --- | --- |
| 2026-11-02 | Exempelkunden AB | 6 | - genomgång av kravlista | |
| 2026-11-03 | Kund B | 7,5 | - uppföljning | |

## Fliken Saldo

Översikt visar **Pengar i bolaget**: saldot på företagskontot minus moms och bolagsskatt som ännu inte är betalda. Saldot skriver du in själv i fliken **Saldo** i samma kalkylark som kostnaderna. Appen skriver aldrig i arket.

- Rubrikerna **Datum** och **Saldo** står på första raden.
- Datum kan vara ett datum i arket eller text som 2026-11-30. Saldot kan vara ett tal eller text som `300 000,00 kr`, och får vara negativt.
- Appen använder den senaste raden som inte ligger efter idag. Är den äldre än en månad visar Översikt en påminnelse om att skriva in ett nytt saldo.
- Saknas fliken, rubrikerna eller en giltig rad visar Översikt vad som ska göras och ingen siffra för "Fritt att använda".

Exempel:

| Datum | Saldo |
| --- | --- |
| 2026-10-31 | 250 000,00 kr |
| 2026-11-30 | 300 000,00 kr |

## Fliken Skatt

Fliken **Skatt** har skatter du redan har betalat, så att de dras av från det som återstår att betala.

- Rubrikerna **Datum**, **Belopp**, **Avser** och **År** står på första raden.
- **Avser** är `Moms`, `Preliminärskatt` eller `Bolagsskatt`. Stora och små bokstäver spelar ingen roll. **År** är det beskattningsår betalningen gäller, fyra siffror. Med brutet räkenskapsår är det året som räkenskapsåret slutar i.
- Belopp och datum skrivs som i fliken Kostnader. Beloppet får inte vara 0. Skriv betalningar som positiva belopp. Ett negativt belopp betyder att pengar kom tillbaka.
- Skriv in momsbetalningar för alla tidigare år. Skriv inte skatter i fliken Kostnader, då räknas de två gånger.
- När det finns ett saldo räknas bara betalningar med datum till och med saldots datum. Betalningar som är senare räknas först när du skriver in ett nytt saldo, och appen säger det på en rad.
- Rader som inte går att läsa listas under Pengar i bolaget, med radnummer, och räknas inte.
- Bolagsskatten är en uppskattning: 20,6 % av resultatet hittills i år och förra året, minus betald preliminärskatt och bolagsskatt. Lön, arbetsgivaravgifter och annat som inte finns i appen räknas inte. Stäm av med din redovisningskonsult.

Exempel:

| Datum | Belopp | Avser | År |
| --- | --- | --- | --- |
| 2026-02-12 | 1 000,00 kr | Moms | 2025 |
| 2026-06-12 | 100,00 kr | Preliminärskatt | 2026 |

## Fliken Bolagskalender

Sidan Tidslinje kan hämta datum från fliken **Bolagskalender** i samma kalkylark med knappen **Hämta från Bolagskalender**. Så snart det finns egna uppgifter i tidslinjen gäller de, och ändringar i fliken syns inte förrän de hämtas. Så länge tidslinjen är tom visar Översikt i stället **Kommande datum** direkt från fliken: det som ska göras och när, till exempel en momsdeklaration eller ett möte med redovisningskonsulten. Appen skriver aldrig i arket.

- Rubrikerna **Datum** och **Vad** krävs och står på första raden. **Klar**, **Länk** och **Anteckning** är valfria.
- Datum kan vara ett datum i arket eller text som 2026-12-23.
- **Klar** kan vara en kryssruta eller text som `x`. Allt ifyllt räknas som klart, utom tomt, `FALSE`, `nej` och talet `0`. Ett datum som skrivs i kolumnen räknas som klart. Klara rader visas inte.
- **Länk** visas som Öppna och måste börja med `https://`. Andra adresser ignoreras.
- Översikt visar passerade datum först, sedan de närmaste 60 dagarna, och räknar resten ("3 datum senare."). Datum de närmaste två veckorna markeras med gult och passerade med rött.
- Saknas fliken eller rubrikerna, eller går en rad inte att läsa, visar Översikt vad som ska göras, med radnummer.

Exempel:

| Datum | Vad | Klar | Länk | Anteckning |
| --- | --- | --- | --- | --- |
| 2026-12-23 | Deklarera moms | | https://example.com/moms | Påhittad anteckning |
| 2026-11-20 | Möte med redovisningskonsulten | x | | |

## Fliken Uppdrag

Översikt visar **Uppdrag** från fliken **Uppdrag** i samma kalkylark: vilka uppdrag du har, när de slutar och när det är dags att förlänga eller hitta nästa. Appen skriver aldrig i arket och läser inte avtalsfilerna.

| Rubrik | Krävs | Innehåll |
| --- | --- | --- |
| Kund | ja | kundens namn, som i appen |
| Uppdrag | nej | kort beskrivning |
| Start | nej | första dagen |
| Slut | ja (rubriken) | sista dagen. Tom cell betyder tills vidare. |
| Påminn dagar innan | nej | heltal 0–365. Tomt betyder 60. |
| Avtal | nej | länk som börjar med `https://`, visas som Avtal. Andra värden används inte. |
| Anteckning | nej | visas i liten text |

- Rubrikerna står på första raden. Datum kan vara ett datum i arket eller text som 2026-12-23. Tomma rader hoppas över.
- Ett uppdrag med slutdatum inom påminnelsetiden markeras med gult och får raden "Dags att förlänga eller hitta nästa uppdrag.". Uppdrag som har slutat visas inte, bara hur många de är.
- Timmarna räknas från appens tidposter på kunden, från Start till och med idag eller Slut. Kundnamnet matchas utan hänsyn till stora och små bokstäver och mellanslag runt namnet. Finns ingen tid på kunden i appen säger raden det.
- Saknas fliken eller rubrikerna, eller går en rad inte att läsa, visar Översikt vad som ska göras, med radnummer.

Exempel:

| Kund | Uppdrag | Start | Slut | Påminn dagar innan | Avtal | Anteckning |
| --- | --- | --- | --- | --- | --- | --- |
| Kund AB | Utveckling | 2026-09-01 | 2027-01-31 | 60 | https://example.com/avtal | Påhittad anteckning |
| Exempel AB | Rådgivning | | | | | |

## Fliken Mål

Översikt visar **Prognos och mål** för innevarande år, och använder fliken **Mål** i samma kalkylark för dina mål. Appen skriver aldrig i arket. Rubrikerna står på första raden. Bara **År** krävs, och övriga kolumner får saknas: då räknas värdet som inte ifyllt. Raden för innevarande år används (finns flera rader för samma år gäller den sista). Med räkenskapsår under Inställningar är **År** det år som räkenskapsåret slutar i, och målet gäller hela räkenskapsåret.

| Rubrik | Krävs | Innehåll |
| --- | --- | --- |
| År | ja | fyra siffror |
| Intäktsmål | nej | kronor exkl. moms för hela året, större än 0 |
| Timmar per vecka | nej | timmar du vill arbeta per vecka, större än 0 och högst 80, till exempel 35 eller 37,5 |
| Lediga dagar kvar | nej | arbetsdagar du tänker vara ledig resten av året (semester), heltal 0–260 |
| Preliminärskatt per månad | nej | den debiterade preliminärskatten per månad i kronor, 0 eller mer |
| Anteckning | nej | fri text, visas inte |

Exempel (påhittade värden):

| År | Intäktsmål | Timmar per vecka | Lediga dagar kvar | Preliminärskatt per månad | Anteckning |
| --- | --- | --- | --- | --- | --- |
| 2026 | 1 200 000 kr | 37,5 | 5 | 3 000 | Påhittad anteckning |

## Utländska köp i fliken Kostnader

Fliken Kostnader kan ha en valfri kolumn **Utländskt köp** med värdet `EU` eller `Utanför EU`. Rubriken måste stavas exakt så. Beloppet är utan svensk moms, momssatsen ska vara 25, och appen räknar den omvända momsen själv. Kolumnen är bara för **tjänster**, till exempel licenser och prenumerationer. Varor som köps från utlandet hanteras inte, så stäm av dem med din redovisningskonsult.

## Spara fakturor och säkerhetskopior i Drive

Appen kan också lägga nya filer i din Drive: varje utfärdad faktura som PDF (och varje kreditfaktura) i en fakturamapp, och säkerhetskopian som en JSON-fil i en egen mapp. För det behöver appen behörigheten `https://www.googleapis.com/auth/drive.file`. Den ger appen åtkomst bara till de mappar du själv väljer i appen och till filer som appen skapar, inte till resten av din Drive. Appen använder den bara för att skapa nya filer: dess kod ändrar eller raderar aldrig något i Drive.

Appen lägger alltid till en ny fil. En faktura som du har lagt i mappen för hand blir därför dubbel när appen sparar den. Lägg inte fakturorna dit själv.

Gör så här en gång:

1. **Slå på Google Picker API.** Öppna [Google Cloud Console](https://console.cloud.google.com/) och välj samma projekt som inloggningen. Gå till **APIs & Services → Library**, sök på **Google Picker API**, öppna det och välj **Enable**.
2. **Skapa en API-nyckel.** Gå till **APIs & Services → Credentials → Create credentials → API key**. Öppna nyckeln och begränsa den:
   - **Application restrictions:** välj **Websites** och lägg till `https://zebastianolsson.github.io/*`.
   - **API restrictions:** välj **Restrict key** och kryssa i **Google Picker API**.

   Spara. Kopiera nyckeln, men lägg den aldrig i repot.
3. **Lägg till behörigheten.** Gå till **Google Auth Platform** (äldre namn: **OAuth consent screen**) → **Data access** → **Add or remove scopes**. Lägg till `https://www.googleapis.com/auth/drive.file` och spara.
4. **Uppdatera databasen.** Öppna SQL Editor i Supabase och kör `supabase/04_drive_spara.sql` (New query, klistra in hela filen, Run).
5. **Ställ in appen.** Öppna **Inställningar**, klistra in API-nyckeln och välj **Spara nyckeln**. Har du redan anslutit Drive tidigare gäller den gamla anslutningen utan den nya behörigheten, och knappen **Anslut Drive** visas inte så länge den är giltig. Välj därför först **Koppla från** under Google Drive och sedan **Anslut Drive**, och godkänn alla tre behörigheterna i Googles fönster. Välj sedan **Välj mapp** för både fakturamappen och säkerhetskopiemappen.

När det är gjort sparas varje faktura i fakturamappen när du utfärdar eller krediterar den, så länge Drive är anslutet. Saknas några fakturor i Drive visas en rad **Synka till Drive** högst upp på sidan Fakturor. Säkerhetskopian sparar du med **Spara i Drive** under Säkerhetskopia i Inställningar.

## Underlag till redovisningen

Sidan **Underlag** samlar en period i en ny mapp i Drive. Den använder samma API-nyckel som fakturamappen, så det behövs ingen ny inställning hos Google.

1. Välj period: ett räkenskapsår eller **Egen period**. Sidan visar summorna och det som är bra att rätta eller känna till först.
2. Välj mappen som underlaget ska läggas i. Webbläsaren kommer ihåg den.
3. Välj **Skapa underlag i Drive**. Appen skapar en ny mapp med `Sammanfattning.pdf`, `Fakturor.csv`, `Kostnader.csv`, `Moms.csv` och undermappen `Fakturor` med fakturorna som PDF. Varje gång blir det en ny mapp, och äldre underlag ändras inte.

- Fakturor räknas på fakturadatum, och utkast ingår aldrig. Kostnadsrader med fel räknas inte, men står sist i `Kostnader.csv` med **Nej** i kolumnen Räknas.
- Kvittona kopieras inte, eftersom appen bara får läsa deras namn. `Kostnader.csv` länkar till dem. Dela därför även kvittomappen med den som ska öppna länkarna.
- Appen delar inte mappen med någon. Det gör du själv i Drive.
- Bryts det halvvägs står det hur många filer som sparades, med en länk till mappen. Ta bort den i Drive och skapa underlaget igen.

## Om något inte fungerar

- **"Google nekade åtkomst"**: välj **Koppla från** och sedan **Anslut Drive**, och godkänn alla tre behörigheterna (kryssa i alla rutor om Google frågar per behörighet). Kontrollera att ditt konto finns bland testanvändarna.
- **Inloggningsfönstret säger att adressen inte är tillåten** (origin mismatch): kontrollera att `https://zebastianolsson.github.io` står exakt så under Authorized JavaScript origins. Ändringen kan ta några minuter att slå igenom.
- **"Arket eller mappen hittades inte"**: kontrollera länkarna under Inställningar och att de pekar på filer som ditt konto kan öppna.
- **Fönstret öppnas inte**: tillåt popup-fönster för appens adress i webbläsaren.
