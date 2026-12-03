# Zbstn

All UI ska följa den grafiska profilen i BRAND.md (färger, typsnitt, logga, ton).

## Regler som inte får brytas
1. **Repot är publikt.** Riktiga kundnamn, priser, timmar, anteckningar, fakturor, orgnr, adresser, bankuppgifter och e-postadresser får aldrig hamna i koden, testerna, dokumenten eller commit-meddelandena. De finns bara i Supabase. Tester använder påhittade värden (t.ex. "Kund AB", "Exempelbolaget AB").
2. Supabase-URL och publishable/anon-nyckel får ligga i repot; datan skyddas av databasreglerna (RLS). Inga hemliga nycklar (service role) i repot.
3. Allt UI på svenska. Datum ÅÅÅÅ-MM-DD, belopp `42 500,00 kr`, timmar `7,5 h`.
4. Pengar räknas i öre och tid i minuter (heltal).
