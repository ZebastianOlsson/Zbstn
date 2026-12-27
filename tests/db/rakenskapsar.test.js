// 05_rakenskapsar.sql: det första räkenskapsårets start och slut i company_settings.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });
beforeEach(async () => { await db.admin.query('truncate company_settings cascade'); });

const save = (s, start, end) => s.q(
  `insert into company_settings (first_fiscal_year_start, first_fiscal_year_end) values ($1, $2)
   on conflict (owner_id) do update set first_fiscal_year_start = excluded.first_fiscal_year_start,
     first_fiscal_year_end = excluded.first_fiscal_year_end`, [start, end]);
const read = (s) => s.q('select first_fiscal_year_start::text as a, first_fiscal_year_end::text as b from company_settings');

test('05: ägaren sparar, ändrar och tömmer sitt räkenskapsår, och andra ser det inte', async () => {
  const a = db.as(USER_A);
  await save(a, '2026-11-10', '2027-02-28');
  assert.deepEqual(await read(a), [{ a: '2026-11-10', b: '2027-02-28' }]);
  assert.deepEqual(await read(db.as(USER_B)), []);
  await save(a, '2026-11-10', '2027-12-31');
  await save(a, null, null);
  assert.deepEqual(await read(a), [{ a: null, b: null }]);
  await assert.rejects(save(db.as(null), '2026-11-10', '2027-02-28'), { code: '42501' });
});

test('05: ogiltiga år nekas, som i js/core/fiscalYear.js', async () => {
  const a = db.as(USER_A);
  for (const [start, end] of [['2026-11-10', null], [null, '2027-02-28'], ['2027-03-01', '2027-02-28'],
    ['2026-11-10', '2027-02-27'], ['2026-11-10', '2028-02-28'], ['2026-06-30', '2027-12-31']]) {
    await assert.rejects(save(a, start, end), { code: '23514' }, `${start} – ${end}`);
  }
  await save(a, '2026-07-01', '2027-12-31');
});
