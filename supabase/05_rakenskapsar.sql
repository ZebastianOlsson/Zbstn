-- Zbstn: räkenskapsår.
--
-- Körs i Supabase efter 01_grund.sql–04_drive_spara.sql: SQL Editor → New query → klistra in hela filen → Run.
-- Kör alltid den här filen igen efter att 01_grund.sql har körts, eftersom 01 tar bort behörigheterna på de
-- kolumner som läggs till här.
-- Filen tål att köras igen. Den skapar bara det som saknas, ersätter behörigheterna och tar aldrig bort data.
--
-- Här sparas det första räkenskapsårets start och slut. Senare räkenskapsår är tolv månader var (js/core/fiscalYear.js).
-- Tomma kolumner betyder kalenderår.

alter table public.company_settings
  add column if not exists first_fiscal_year_start date,
  add column if not exists first_fiscal_year_end date;

-- Båda eller ingen, slutet efter starten, sista dagen i en månad och högst 18 månader.
alter table public.company_settings drop constraint if exists company_settings_first_fiscal_year_check;
alter table public.company_settings add constraint company_settings_first_fiscal_year_check check (
  (first_fiscal_year_start is null and first_fiscal_year_end is null)
  or (
    first_fiscal_year_start is not null and first_fiscal_year_end is not null
    and first_fiscal_year_end > first_fiscal_year_start
    and extract(day from first_fiscal_year_end + 1) = 1
    and first_fiscal_year_end < first_fiscal_year_start + interval '18 months'
  )
);

revoke insert (first_fiscal_year_start, first_fiscal_year_end), update (first_fiscal_year_start, first_fiscal_year_end)
  on public.company_settings from public, anon, authenticated;

grant insert (first_fiscal_year_start, first_fiscal_year_end), update (first_fiscal_year_start, first_fiscal_year_end)
  on public.company_settings to authenticated;
