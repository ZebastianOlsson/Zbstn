import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpenseSheet } from '../../js/core/expenses.js';
import { vatReport } from '../../js/core/vat.js';

const inv = (date, ex, status = 'issued', credits = null) => ({
  invoice_date: date, status, credits_invoice_id: credits, amount_ex_vat_ore: ex, vat_ore: ex / 4,
});
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning', 'Utländskt köp'];
const sheet = (...lines) => parseExpenseSheet([HEADER, ...lines]).rows;
const line = (date, amount, rate, vat, foreign) => [date, 'Leverantör AB', amount, rate, vat, 'Kat', 'k.pdf', '', foreign];

const invoices = [
  inv('2026-01-15', 100000),
  inv('2026-03-10', 200000),
  inv('2026-03-20', -40000, 'issued', 1),
  inv('2025-12-31', 900000),
  inv('2026-05-01', 500000, 'draft'),
];

test('rutor 05 och 10 från fakturor, kreditering negativ, andra år och utkast utanför', () => {
  const r = vatReport(invoices, [], '2026');
  assert.equal(r.box05, 260000);
  assert.equal(r.box10, 65000);
});

test('rutor 21, 22, 30, 48, 49 med svensk, EU- och icke-EU-rad', () => {
  const rows = sheet(
    line('2026-02-01', 125, 25, '', ''),
    line('2026-03-05', 1000, 25, '', 'EU'),
    line('2026-04-05', 400, 25, '', 'Utanför EU'),
  );
  const r = vatReport(invoices, rows, '2026');
  assert.equal(r.box21, 100000);
  assert.equal(r.box22, 40000);
  assert.equal(r.box30, 35000);
  assert.equal(r.box48, 2500 + 35000);
  assert.equal(r.box49, 65000 + 35000 - 37500);
  assert.equal(r.skipped, 0);
});

test('felrad inom året och rader utan giltigt datum ger skipped; felrad i annat år gör det inte', () => {
  const rows = sheet(
    line('2026-02-01', 125, 25, '', ''),
    line('2026-02-02', 'x', 25, '', ''),
    line('2025-02-02', 'x', 25, '', ''),
    line('', 125, 25, '', ''),
  );
  const r = vatReport([], rows, '2026');
  assert.equal(r.skipped, 2); // raden med fel belopp och raden utan datum
  assert.equal(r.box48, 2500);
});

test('rader med ogiltigt eller saknat datum räknas i skipped, och i varje år', () => {
  const rows = sheet(line('2026-13-05', 125, 25, '', ''), line('', 125, 25, '', ''), line('2026-02-01', 125, 25, '', ''));
  for (const year of ['2026', '2025']) assert.equal(vatReport([], rows, year).skipped, 2, year);
  assert.equal(vatReport([], rows, '2026').box48, 2500);
});

test('rows null ger null i Drive-rutorna', () => {
  const r = vatReport(invoices, null, '2026');
  assert.equal(r.box05, 260000);
  for (const k of ['box21', 'box22', 'box30', 'box48', 'box49', 'skipped']) assert.equal(r[k], null, k);
  assert.equal(r.months.length, 12);
  assert.equal(r.months[2].outOre, 50000 - 10000);
  assert.equal(r.months[2].inOre, null);
  assert.equal(r.months[2].netOre, null);
});

test('månadstabell: tolv månader och rätt netto', () => {
  const rows = sheet(line('2026-03-05', 1000, 25, '', 'EU'), line('2026-03-06', 125, 25, '', ''));
  const r = vatReport(invoices, rows, '2026');
  assert.deepEqual(r.months.map((m) => m.month), Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
  assert.deepEqual(r.months[2], { month: '2026-03', outOre: 40000 + 25000, inOre: 2500 + 25000, netOre: 65000 - 27500 });
  assert.deepEqual(r.months[0], { month: '2026-01', outOre: 25000, inOre: 0, netOre: 25000 });
});

test('tomt år ger nollor', () => {
  const r = vatReport([], [], '2027');
  for (const k of ['box05', 'box10', 'box21', 'box22', 'box30', 'box48', 'box49', 'skipped']) assert.equal(r[k], 0, k);
  assert.equal(r.months.length, 12);
  assert.ok(r.months.every((m) => m.outOre === 0 && m.inOre === 0 && m.netOre === 0));
});
