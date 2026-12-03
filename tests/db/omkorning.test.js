// Ägaren klistrar in SQL-filerna igen i en databas som redan har data. Inget får försvinna, och
// behörigheterna ska bli desamma igen (02 körs alltid efter 01).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });

const A = () => db.as(USER_A);
const denied = { code: '42501' };

async function snapshot() {
  const tables = ['company_settings', 'customers', 'projects', 'time_entries', 'invoices', 'invoice_lines', 'invoice_specification'];
  const result = {};
  for (const t of tables) {
    result[t] = (await db.admin.query(`select * from ${t} order by 1`)).rows;
  }
  return result;
}

async function assertStillGuarded(customerId, freeEntryId, invoiceId) {
  assert.equal((await A().q('select id from invoices')).length >= 1, true);
  assert.equal((await A().q('select id from invoice_list')).length >= 1, true);
  assert.equal((await A().q('select id from invoice_lines')).length >= 1, true);
  await assert.rejects(A().q("insert into invoices (customer_id, period_from, period_to) values ($1, '2026-11-01', '2026-11-30')", [customerId]), denied);
  await assert.rejects(A().q('update invoices set total_ore = 1'), denied);
  await assert.rejects(A().q('delete from invoice_lines'), denied);
  await assert.rejects(A().q('update time_entries set invoice_id = $1 where id = $2', [invoiceId, freeEntryId]), denied);
  await assert.rejects(db.as(null).q('select * from invoices'), denied);
  await A().q("update company_settings set seat = 'Exempelstad'");
  await A().q("update customers set address = 'Exempelgatan 1' where id = $1", [customerId]);
  const [r] = await A().q(
    "select public.create_draft($1, '2026-11-01'::date, '2026-11-30'::date, array[$2]::bigint[]) as id", [customerId, freeEntryId]);
  await A().q('select public.delete_draft($1)', [r.id]);
}

test('01 och 02 kan köras igen på en databas med fakturor', async () => {
  const a = A();
  await a.q("insert into company_settings (default_hourly_rate_ore, name, f_tax_approved) values (100000, 'Exempelbolaget AB', true)");
  const [c] = await a.q("insert into customers (name, hourly_rate_ore, org_number) values ('Kund AB', 100000, '000000-0000') returning id");
  const [p] = await a.q('select id from projects where customer_id = $1', [c.id]);
  const ids = [];
  for (const [date, minutes] of [['2026-11-03', 240], ['2026-11-04', 210], ['2026-11-05', 60]]) {
    const [e] = await a.q("insert into time_entries (date, project_id, minutes, notes) values ($1, $2, $3, '- Möte') returning id", [date, p.id, minutes]);
    ids.push(e.id);
  }
  const [inv] = await a.q(
    "select public.create_draft($1, '2026-11-01'::date, '2026-11-30'::date, $2::bigint[]) as id", [c.id, ids.slice(0, 2)]);
  await a.q("select public.update_draft($1, '2026-11-01'::date, '2026-11-30'::date, false, 'Enligt avtal.')", [inv.id]);
  const before = await snapshot();
  assert.equal(before.invoice_lines.length, 1);

  await db.apply('01_grund.sql', '02_fakturering.sql');
  assert.deepEqual(await snapshot(), before);
  await assertStillGuarded(c.id, ids[2], inv.id);

  const between = await snapshot();
  await db.apply('02_fakturering.sql');
  assert.deepEqual(await snapshot(), between);
  await assertStillGuarded(c.id, ids[2], inv.id);

  // Kolumnerna fick inga dubbla villkor eller främmande nycklar vid omkörningen.
  const { rows } = await db.admin.query(
    `select conrelid::regclass::text as t, count(*) as n
     from pg_constraint
     where conrelid in ('public.time_entries'::regclass, 'public.company_settings'::regclass)
       and contype in ('f', 'c')
     group by 1 order by 1`);
  assert.deepEqual(rows, [
    { t: 'company_settings', n: '2' },
    { t: 'time_entries', n: '4' },
  ]);
});

test('02 första gången på en databas som bara har 01 och data', async () => {
  const old = await freshDb({ files: ['01_grund.sql'] });
  try {
    const a = old.as(USER_A);
    await a.q('insert into company_settings (default_hourly_rate_ore) values (100000)');
    const [c] = await a.q("insert into customers (name, hourly_rate_ore) values ('Kund AB', 100000) returning id");
    const [p] = await a.q('select id from projects where customer_id = $1', [c.id]);
    const [e] = await a.q("insert into time_entries (date, project_id, minutes, notes) values ('2026-11-03', $1, 240, '- Möte') returning id", [p.id]);
    const before = (await old.admin.query('select id, date::text, project_id, minutes, notes, updated_at from time_entries')).rows;

    await old.apply('02_fakturering.sql');

    assert.deepEqual((await old.admin.query('select id, date::text, project_id, minutes, notes, updated_at from time_entries')).rows, before);
    assert.deepEqual(await a.q('select invoice_id from time_entries'), [{ invoice_id: null }]);
    assert.deepEqual(
      await a.q('select default_hourly_rate_ore, f_tax_approved, next_invoice_number, name from company_settings'),
      [{ default_hourly_rate_ore: '100000', f_tax_approved: false, next_invoice_number: '1', name: null }],
    );
    const [inv] = await a.q("select public.create_draft($1, '2026-11-01'::date, '2026-11-30'::date, array[$2]::bigint[]) as id", [c.id, e.id]);
    const [row] = await a.q('select total_ore from invoices where id = $1', [inv.id]);
    assert.equal(row.total_ore, '500000');
  } finally {
    await old.drop();
  }
});

test('01 och 02 kan köras igen när fakturor är utfärdade och krediterade', async () => {
  const fresh = await freshDb();
  try {
    const a = fresh.as(USER_A);
    await a.q(`insert into company_settings (name, org_number, vat_number, address, seat, f_tax_approved, bankgiro)
      values ('Exempelbolaget AB', '000000-0000', 'SE000000000001', 'Exempelgatan 1', 'Exempelstad', true, '000-0000')`);
    const [c] = await a.q("insert into customers (name, hourly_rate_ore, address) values ('Kund AB', 100000, 'Kundvägen 2') returning id");
    const [p] = await a.q('select id from projects where customer_id = $1', [c.id]);
    const ids = [];
    for (const date of ['2026-11-03', '2026-11-04']) {
      const [e] = await a.q("insert into time_entries (date, project_id, minutes, notes) values ($1, $2, 60, '- Möte') returning id", [date, p.id]);
      ids.push(e.id);
    }
    const issued = [];
    for (const id of ids) {
      const [d] = await a.q("select public.create_draft($1, '2026-11-01'::date, '2026-11-30'::date, array[$2]::bigint[]) as id", [c.id, id]);
      await a.q("select public.issue_invoice($1, '2026-12-05'::date, '2027-01-04'::date)", [d.id]);
      issued.push(d.id);
    }
    await a.q("select public.mark_paid($1, '2026-12-10'::date)", [issued[0]]);
    await a.q("select public.credit_invoice($1, '2026-12-11'::date)", [issued[0]]);
    await a.q('insert into storage.objects (bucket_id, name) values ($1, $2)', ['fakturor', `${USER_A}/faktura-2.pdf`]);
    await a.q('select public.set_invoice_pdf($1, $2)', [issued[1], `${USER_A}/faktura-2.pdf`]);

    const tables = ['company_settings', 'customers', 'projects', 'time_entries', 'invoices', 'invoice_lines',
      'invoice_specification', 'storage.buckets', 'storage.objects'];
    const snapshot = async () => {
      const result = {};
      for (const t of tables) result[t] = (await fresh.admin.query(`select * from ${t} order by 1, 2`)).rows;
      return result;
    };
    const before = await snapshot();
    await fresh.apply('01_grund.sql', '02_fakturering.sql');
    assert.deepEqual(await snapshot(), before);

    // Skyddet och lagringsreglerna gäller fortfarande.
    await assert.rejects(a.q('update time_entries set minutes = 30 where id = $1', [ids[1]]),
      { code: 'ZB400', message: 'Tidposten ligger på faktura 2 och kan inte ändras.' });
    await assert.rejects(a.q('insert into storage.objects (bucket_id, name) values ($1, $2)', ['fakturor', 'annan/faktura-9.pdf']), denied);
    assert.equal((await a.q('select name from storage.objects')).length, 1);
    assert.deepEqual(
      (await a.q("select public.credit_invoice($1, '2026-12-12'::date) as id", [issued[1]])).length, 1);
  } finally {
    await fresh.drop();
  }
});
