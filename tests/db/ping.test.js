// 06_ping.sql: anropet som håller Supabase-projektet igång (.github/workflows/hall-igang.yml).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });

test('06: zb_ping svarar utan inloggning, och bara med ett klockslag', async () => {
  for (const user of [null, USER_A]) assert.ok(await db.as(user).rpc('zb_ping') instanceof Date);
});

test('06: utan inloggning går det fortfarande inte att läsa någon tabell eller anropa någon annan funktion', async () => {
  const { rows: tables } = await db.admin.query(`select c.relname from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and has_table_privilege('anon', c.oid, 'select')`);
  assert.deepEqual(tables, []);
  const { rows: functions } = await db.admin.query(`select p.proname as name from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')`);
  assert.deepEqual(functions, [{ name: 'zb_ping' }]);
});
