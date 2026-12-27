// 07_tidslinje.sql: tidslinjens uppgifter i company_tasks.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });
beforeEach(async () => { await db.admin.query('truncate company_tasks'); });

const add = async (s, title = 'Påhittat', category = 'tax') => (await s.q(
  "insert into company_tasks (title, due_date, category) values ($1, '2026-12-10', $2) returning id", [title, category]))[0].id;

test('07: ägaren lägger till, bockar av och tar bort. Andra ser och ändrar inget', async () => {
  const [a, b] = [db.as(USER_A), db.as(USER_B)];
  const id = await add(a);
  assert.deepEqual(await b.q('select id from company_tasks'), []);
  assert.deepEqual(await b.q("update company_tasks set title = 'x' returning id"), []);
  assert.deepEqual(await b.q('delete from company_tasks returning id'), []);
  await a.q("update company_tasks set done_on = '2026-12-09' where id = $1", [id]);
  assert.deepEqual(await a.q('select title, done_on::text from company_tasks'), [{ title: 'Påhittat', done_on: '2026-12-09' }]);
  await a.q('delete from company_tasks');
  assert.deepEqual(await a.q('select id from company_tasks'), []);
  for (const sql of ['select * from company_tasks', 'delete from company_tasks']) await assert.rejects(db.as(null).q(sql), { code: '42501' });
  await assert.rejects(add(db.as(null)), { code: '42501' });
});

test('07: ogiltiga värden nekas, och ägaren kan inte sättas', async () => {
  const a = db.as(USER_A);
  await assert.rejects(add(a, ' '), { code: '23514' });
  await assert.rejects(add(a, 'x', 'annat'), { code: '23514' });
  await assert.rejects(a.q("insert into company_tasks (title, category, link) values ('x', 'tax', 'javascript:alert(1)')"), { code: '23514' });
  await assert.rejects(a.q("insert into company_tasks (title, category, owner_id) values ('x', 'tax', $1)", [USER_B]), { code: '42501' });
});

test('07: auto_key är unik per ägare, och en omkörning behåller raderna', async () => {
  const auto = (s) => s.q("insert into company_tasks (title, category, auto_key) values ('x', 'company', 'stamma:2027-02-28')");
  await auto(db.as(USER_A));
  await auto(db.as(USER_B));
  await assert.rejects(auto(db.as(USER_A)), { code: '23505' });
  await add(db.as(USER_A));
  await add(db.as(USER_A)); // egna uppgifter får se likadana ut
  await db.apply('01_grund.sql', '02_fakturering.sql', '03_drive.sql', '04_drive_spara.sql', '05_rakenskapsar.sql', '06_ping.sql', '07_tidslinje.sql');
  assert.equal((await db.as(USER_A).q('select id from company_tasks')).length, 3);
});
