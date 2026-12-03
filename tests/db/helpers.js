// Hjälpare för databastesterna: en färsk databas per testfil, med Supabase-stubben och alla
// supabase/*.sql (var och en körd två gånger, så att idempotensen prövas).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUB = join(ROOT, 'tests', 'db', 'supabase-stub.sql');
const SQL_DIR = join(ROOT, 'supabase');

export const USER_A = '00000000-0000-4000-8000-00000000000a';
export const USER_B = '00000000-0000-4000-8000-00000000000b';

async function connect(database) {
  const client = new pg.Client({ database });
  await client.connect();
  return client;
}

function sqlFiles() {
  return readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => join(SQL_DIR, f));
}

// En session som en inloggad användare (uid) eller anon (null). Varje anrop är en egen transaktion.
function session(client, uid) {
  async function q(sql, params = []) {
    await client.query('begin');
    try {
      await client.query(uid === null ? 'set local role anon' : 'set local role authenticated');
      await client.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
      const result = await client.query(sql, params);
      await client.query('commit');
      return result.rows;
    } catch (err) {
      await client.query('rollback');
      throw err;
    }
  }
  async function rpc(name, args = {}) {
    const keys = Object.keys(args);
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
    const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
    const rows = await q(`select public.${name}(${list}) as result`, values);
    return rows[0].result;
  }
  return { q, rpc };
}

// Fakturadatumet får inte vara senare än idag (zb_today). Testerna har fasta datum, så med today
// ersätts zb_today med ett fast datum efter varje körning av SQL-filerna.
function fixedToday(today) {
  return `create or replace function public.zb_today() returns date
    language sql stable security definer set search_path = public, pg_temp
    as $$ select '${today}'::date $$`;
}

// files: vilka filer ur supabase/ som körs (standard alla), t.ex. ['01_grund.sql'] för en databas
// som ägaren ännu inte har kört senare filer i. today: fast "idag" (ÅÅÅÅ-MM-DD) för databasen.
export async function freshDb({ files, today } = {}) {
  if (today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`Ogiltigt datum: ${today}`);
  const name = `zbstn_test_${randomBytes(6).toString('hex')}`;
  const root = await connect('postgres');
  await root.query(`create database ${name}`);
  await root.end();

  const admin = await connect(name);
  const paths = files ? files.map((f) => join(SQL_DIR, f)) : sqlFiles();
  for (const file of [STUB, ...paths]) {
    const sql = readFileSync(file, 'utf8');
    const runs = file === STUB ? 1 : 2;
    for (let i = 0; i < runs; i++) await admin.query(sql);
  }
  if (today) await admin.query(fixedToday(today));

  const app = await connect(name);
  return {
    admin,
    as: (uid) => session(app, uid),
    // Kör om filer ur supabase/ (t.ex. '01_grund.sql') som admin, som när ägaren klistrar in dem igen.
    async apply(...files) {
      for (const file of files) await admin.query(readFileSync(join(SQL_DIR, file), 'utf8'));
      if (today) await admin.query(fixedToday(today));
    },
    // Kör SQL-text som admin, t.ex. en äldre version av en fil.
    applySql: (sql) => admin.query(sql),
    // En egen uppkoppling för tester av samtidiga transaktioner. Anroparen stänger den med end().
    connection: () => connect(name),
    async drop() {
      await app.end();
      await admin.end();
      const root = await connect('postgres');
      await root.query(`drop database if exists ${name} with (force)`);
      await root.end();
    },
  };
}
