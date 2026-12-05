// 03_drive.sql: id:na för kalkylarket och kvittomappen i company_settings.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });
beforeEach(async () => { await db.admin.query('truncate company_settings'); });

const A = () => db.as(USER_A);
const B = () => db.as(USER_B);
const SHEET = 'AbC_123-xyzAbC_123-xyz';
const FOLDER = 'Fold3r_Id-0123456789';
const denied = { code: '42501' };

// Samma form som appens upsert (PostgREST med resolution=merge-duplicates).
const save = (session, sheet, folder) => session.q(
  `insert into company_settings (google_sheet_id, receipts_folder_id) values ($1, $2)
   on conflict (owner_id) do update set google_sheet_id = excluded.google_sheet_id,
     receipts_folder_id = excluded.receipts_folder_id
   returning google_sheet_id, receipts_folder_id`, [sheet, folder]);

const ids = (session) => session.q('select google_sheet_id, receipts_folder_id from company_settings');

test('03_drive: kolumnerna finns och ägaren kan spara id', async () => {
  assert.deepEqual(await save(A(), SHEET, FOLDER), [{ google_sheet_id: SHEET, receipts_folder_id: FOLDER }]);
  await save(A(), null, FOLDER);
  assert.deepEqual(await ids(A()), [{ google_sheet_id: null, receipts_folder_id: FOLDER }]);
  // Andra inställningar på samma rad påverkas inte.
  await A().q('update company_settings set default_hourly_rate_ore = 100000');
  assert.deepEqual(await ids(A()), [{ google_sheet_id: null, receipts_folder_id: FOLDER }]);
});

test('03_drive: id med otillåtna tecken nekas', async () => {
  const check = { code: '23514' };
  await assert.rejects(save(A(), 'a/b c', null), check);
  await assert.rejects(save(A(), null, 'a/b c'), check);
  await assert.rejects(save(A(), 'kort', null), check); // under 10 tecken
  await assert.rejects(save(A(), 'x'.repeat(201), null), check);
  await assert.rejects(save(A(), `${SHEET}'`, null), check);
  assert.deepEqual(await ids(A()), []);
  await save(A(), 'x'.repeat(200), 'abcdefghij');
});

test('03_drive: en annan användare ser inte ägarens id', async () => {
  await save(A(), SHEET, FOLDER);
  assert.deepEqual(await ids(B()), []);
  await B().q("update company_settings set google_sheet_id = 'Annat_id_0123456789'");
  assert.deepEqual(await ids(A()), [{ google_sheet_id: SHEET, receipts_folder_id: FOLDER }]);
  await assert.rejects(db.as(null).q('select google_sheet_id from company_settings'), denied);
  await assert.rejects(db.as(null).q(`insert into company_settings (google_sheet_id) values ('${SHEET}')`), denied);
});

test('03_drive: anon får ingenting på kolumnerna, authenticated får läsa, lägga in och ändra', async () => {
  const { rows } = await db.admin.query(
    `select grantee, privilege_type from information_schema.column_privileges
     where table_schema = 'public' and table_name = 'company_settings'
       and column_name in ('google_sheet_id', 'receipts_folder_id') and grantee in ('anon', 'authenticated')
     group by 1, 2 order by 1, 2`);
  assert.deepEqual(rows, [
    { grantee: 'authenticated', privilege_type: 'INSERT' },
    { grantee: 'authenticated', privilege_type: 'SELECT' },
    { grantee: 'authenticated', privilege_type: 'UPDATE' },
  ]);
});

test('03_drive: kan köras två gånger', async () => {
  await save(A(), SHEET, FOLDER);
  const constraints = async () => (await db.admin.query(
    `select conname from pg_constraint where conrelid = 'public.company_settings'::regclass and contype = 'c'
     order by 1`)).rows.map((r) => r.conname);
  const before = await constraints();
  await db.apply('03_drive.sql', '03_drive.sql');
  assert.deepEqual(await constraints(), before);
  assert.deepEqual(await ids(A()), [{ google_sheet_id: SHEET, receipts_folder_id: FOLDER }]);
  // 01 tar bort behörigheterna på kolumnerna; 02 och 03 efter 01 ger tillbaka dem.
  await db.apply('01_grund.sql', '02_fakturering.sql', '03_drive.sql');
  assert.deepEqual(await ids(A()), [{ google_sheet_id: SHEET, receipts_folder_id: FOLDER }]);
  await save(A(), FOLDER, SHEET);
  assert.deepEqual(await ids(A()), [{ google_sheet_id: FOLDER, receipts_folder_id: SHEET }]);
});
