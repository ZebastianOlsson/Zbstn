-- Zbstn: anropet som håller projektet igång.
--
-- Körs i Supabase efter 01_grund.sql–05_rakenskapsar.sql: SQL Editor → New query → klistra in hela filen → Run.
-- Filen tål att köras igen och rör ingen data.
--
-- Supabase pausar gratisprojekt vars databas används för lite. .github/workflows/hall-igang.yml anropar därför funktionen
-- några gånger om dagen. Den svarar med databasens klocka, läser ingen tabell och är det enda som går att anropa utan inloggning.

create or replace function public.zb_ping() returns timestamptz
  language sql stable security invoker set search_path = pg_catalog, pg_temp
  as $$ select now() $$;

revoke all on function public.zb_ping() from public;
grant execute on function public.zb_ping() to anon, authenticated;
