-- Zbstn, etapp 4: spara fakturor och säkerhetskopior i Google Drive.
--
-- Körs i Supabase efter 01_grund.sql, 02_fakturering.sql och 03_drive.sql: SQL Editor → New query → klistra in
-- hela filen → Run. Kör alltid den här filen igen efter att 01_grund.sql har körts, eftersom 01 tar bort
-- behörigheterna på de kolumner som läggs till här.
-- Filen tål att köras igen. Den skapar bara det som saknas, ersätter behörigheterna och tar aldrig bort data.
--
-- company_settings får fakturamappen, kopiemappen (id och visningsnamn) och ägarens API-nyckel för Googles
-- filväljare. Inget av det hör hemma i repot. Tabellen invoice_drive_files håller reda på vilka fakturor som
-- redan är sparade i Drive. Den är skild från invoices, eftersom utfärdade fakturor är låsta.

-- ---------------------------------------------------------------------------
-- Nya kolumner
-- ---------------------------------------------------------------------------

alter table public.company_settings
  add column if not exists invoices_folder_id text check (invoices_folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  add column if not exists backups_folder_id text check (backups_folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  add column if not exists invoices_folder_name text check (char_length(invoices_folder_name) between 1 and 200),
  add column if not exists backups_folder_name text check (char_length(backups_folder_name) between 1 and 200),
  add column if not exists google_api_key text check (google_api_key ~ '^[A-Za-z0-9_-]{20,100}$');

-- ---------------------------------------------------------------------------
-- Vilka fakturor som är sparade i Drive
-- ---------------------------------------------------------------------------

create table if not exists public.invoice_drive_files (
  invoice_id bigint primary key references public.invoices (id),
  owner_id uuid not null default auth.uid(),
  drive_file_id text not null check (drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  folder_id text not null check (folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  saved_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Radnivåskydd: ägaren läser sina rader och lägger till rader för sina egna utfärdade fakturor.
-- Det finns inga regler för update och delete.
-- ---------------------------------------------------------------------------

alter table public.invoice_drive_files enable row level security;

drop policy if exists invoice_drive_files_select on public.invoice_drive_files;
create policy invoice_drive_files_select on public.invoice_drive_files
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists invoice_drive_files_insert on public.invoice_drive_files;
create policy invoice_drive_files_insert on public.invoice_drive_files
  for insert to authenticated with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.invoices i
      where i.id = invoice_id and i.owner_id = (select auth.uid()) and i.status <> 'draft'
    )
  );

-- ---------------------------------------------------------------------------
-- Behörigheter. Först tas allt bort, så att körningen alltid ger exakt denna uppsättning.
-- Läsning av company_settings ges redan för hela tabellen i 01_grund.sql. anon får ingenting.
-- ---------------------------------------------------------------------------

revoke insert (invoices_folder_id, backups_folder_id, invoices_folder_name, backups_folder_name, google_api_key),
       update (invoices_folder_id, backups_folder_id, invoices_folder_name, backups_folder_name, google_api_key)
  on public.company_settings from public, anon, authenticated;

grant insert (invoices_folder_id, backups_folder_id, invoices_folder_name, backups_folder_name, google_api_key),
      update (invoices_folder_id, backups_folder_id, invoices_folder_name, backups_folder_name, google_api_key)
  on public.company_settings to authenticated;

revoke all on table public.invoice_drive_files from public, anon, authenticated;
grant select, insert on table public.invoice_drive_files to authenticated;
