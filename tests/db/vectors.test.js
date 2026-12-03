// Samma testfall som js/core/invoice.js (tests/vectors/*.json), här mot SQL-funktionerna och
// radernas genererade kolumn. Körs som admin, eftersom funktionerna är interna.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, USER_A } from './helpers.js';

const readVectors = (name) => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), 'utf8'));
const math = readVectors('invoice-math.json');
const periods = readVectors('period-text.json');

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });

test('zb_totals ger samma summor som invoiceTotals', async () => {
  for (const c of math.totals) {
    const { rows: [r] } = await db.admin.query(
      `select t.ex_vat, t.vat, t.rounding, t.total
       from public.zb_totals((select coalesce(sum(a), 0) from unnest($1::bigint[]) a)::bigint, 25) t`,
      [c.amounts],
    );
    assert.deepEqual(
      { exVat: Number(r.ex_vat), vat: Number(r.vat), rounding: Number(r.rounding), total: Number(r.total) },
      { exVat: c.exVat, vat: c.vat, rounding: c.rounding, total: c.total },
      `amounts ${JSON.stringify(c.amounts)}`,
    );
  }
});

test('radens genererade belopp ger samma värde som lineAmount', async () => {
  const admin = db.admin;
  const { rows: [customer] } = await admin.query(
    "insert into customers (owner_id, name, hourly_rate_ore) values ($1, 'Kund AB', 100000) returning id", [USER_A]);
  const { rows: [project] } = await admin.query('select id from projects where customer_id = $1', [customer.id]);
  const { rows: [invoice] } = await admin.query(
    `insert into invoices (owner_id, customer_id, period_from, period_to)
     values ($1, $2, '2026-11-01', '2026-11-30') returning id`, [USER_A, customer.id]);
  for (const c of math.lines) {
    const { rows: [line] } = await admin.query(
      `insert into invoice_lines (owner_id, invoice_id, project_id, description, minutes, hourly_rate_ore)
       values ($1, $2, $3, 'Rad', $4, $5) returning amount_ore`,
      [USER_A, invoice.id, project.id, c.minutes, c.rate],
    );
    assert.equal(Number(line.amount_ore), c.amount, `${c.minutes} min à ${c.rate}`);
  }
});

test('zb_period_text ger samma text som periodText', async () => {
  for (const c of periods) {
    const { rows: [r] } = await db.admin.query('select public.zb_period_text($1::date, $2::date) as text', [c.from, c.to]);
    assert.equal(r.text, c.text, `${c.from} – ${c.to}`);
  }
});
