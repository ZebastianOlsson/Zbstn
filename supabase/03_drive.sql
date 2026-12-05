-- Zbstn, etapp 3: kostnader från Google Drive.
--
-- Körs i Supabase efter 01_grund.sql och 02_fakturering.sql: SQL Editor → New query → klistra in hela
-- filen → Run. Kör alltid den här filen igen efter att 01_grund.sql har körts, eftersom 01 tar bort
-- behörigheterna på de kolumner som läggs till här.
-- Filen tål att köras igen. Den skapar bara det som saknas, ersätter behörigheterna och tar aldrig bort data.
--
-- Appen läser kostnaderna och kvittona direkt från ägarens Drive och sparar ingen kopia. Här sparas bara
-- vilket kalkylark och vilken kvittomapp som ska läsas, som Drive-id:n (aldrig i repot).

-- ---------------------------------------------------------------------------
-- Nya kolumner
-- ---------------------------------------------------------------------------

alter table public.company_settings
  add column if not exists google_sheet_id text check (google_sheet_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  add column if not exists receipts_folder_id text check (receipts_folder_id ~ '^[A-Za-z0-9_-]{10,200}$');

-- ---------------------------------------------------------------------------
-- Behörigheter. Först tas allt bort, så att körningen alltid ger exakt denna uppsättning.
-- Läsning ges redan för hela tabellen i 01_grund.sql. anon får ingenting.
-- ---------------------------------------------------------------------------

revoke insert (google_sheet_id, receipts_folder_id), update (google_sheet_id, receipts_folder_id)
  on public.company_settings from public, anon, authenticated;

grant insert (google_sheet_id, receipts_folder_id), update (google_sheet_id, receipts_folder_id)
  on public.company_settings to authenticated;
