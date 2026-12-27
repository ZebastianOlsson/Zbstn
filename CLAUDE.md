# Zbstn

All UI ska följa den grafiska profilen i BRAND.md (färger, typsnitt, logga, ton).

## Regler som inte får brytas
1. **Repot är publikt.** Riktiga kundnamn, priser, timmar, anteckningar, fakturor, orgnr, adresser, bankuppgifter och e-postadresser får aldrig hamna i koden, testerna, dokumenten eller commit-meddelandena. De finns bara i Supabase. Tester använder påhittade värden (t.ex. "Kund AB", "Exempelbolaget AB").
2. Supabase-URL och publishable/anon-nyckel får ligga i repot; datan skyddas av databasreglerna (RLS). Inga hemliga nycklar (service role) i repot.
3. Allt UI på svenska. Datum ÅÅÅÅ-MM-DD, belopp `42 500,00 kr`, timmar `7,5 h`. Formateringen är kulturoberoende och görs i `js/core/format.js` (aldrig `toLocaleString`/`Intl`).
4. Pengar räknas i öre och tid i minuter (heltal), med avrundning i `js/core/math.js`. Datum är strängar `ÅÅÅÅ-MM-DD`; "idag" är det lokala datumet (`todayIso()`).
5. Beräkningar ligger i `js/core` och testas i `tests/core`.

## Teknik
- Vanliga ES-moduler som webbläsaren laddar direkt: inga ramverk, inget byggsteg. Tredjepartskod ligger i `vendor/` med version i filnamnet. Node-paket används bara i tester.
- Backend: Supabase (Postgres, inloggning, Storage). Publiceras med GitHub Pages från `main`.

## Filer
- `index.html`, `config.js`, `css/` (`tokens.css` är profilen), `fonts/`, `vendor/`.
- `js/` – `app.js` (rutter), `api.js`, `ui.js`, `timeData.js`, `invoiceData.js`, `handoverDrive.js`, `taskData.js`; `js/core/` ren logik; `js/views/` sidorna; `js/pdf/` fakturans PDF.
- `supabase/` – numrerade SQL-filer (`01_grund.sql` till `07_tidslinje.sql`). `.github/workflows/hall-igang.yml` anropar `zb_ping` så att projektet inte pausas.
- `tests/core` (logik), `tests/ui` (Playwright mot låtsad Supabase), `tests/db` (Postgres 16), `tests/vectors` (delade testfall).

## Arbetsflöde
1. Ändra. Nya databasändringar läggs i en ny numrerad SQL-fil i `supabase/`, som tål att köras flera gånger och aldrig tar bort data. Kör alla senare filer igen, i nummerordning, efter varje körning av `01_grund.sql`.
2. Testa: `npm test` och `npm run test:db` ska vara gröna (databastesterna kräver lokal Postgres 16, se README).
3. Committa med ett kort meddelande på svenska och pusha till `main` (`git push origin HEAD:main`). Inga pull requests. Den lokala pre-commit-kontrollen får aldrig kringgås.
