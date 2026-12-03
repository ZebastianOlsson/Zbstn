#!/usr/bin/env bash
# Kör databastesterna mot en lokal Postgres 16 (se tests/db/supabase-stub.sql).
set -euo pipefail
cd "$(dirname "$0")/../.."

service postgresql start >/dev/null

# Uppstarten går som postgres via socket, oberoende av PG*-variabler i skalet.
env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD -u PGDATABASE \
  runuser -u postgres -- psql -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'zbstn_test') then
    create role zbstn_test login superuser password 'zbstn_test';
  end if;
end
$$;
SQL

PGHOST=localhost PGUSER=zbstn_test PGPASSWORD=zbstn_test node --test "tests/db/**/*.test.js"
