import test from 'node:test';
import assert from 'node:assert/strict';
import { companyMoney, parseBalanceSheet, parseTaxSheet, CORPORATE_TAX_PERMILLE } from '../../js/core/companyMoney.js';
import { parseExpenseSheet } from '../../js/core/expenses.js';

const TODAY = '2026-12-11';
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats'];
const costs = (...data) => parseExpenseSheet([HEADER, ...data]).rows;
const inv = (invoice_date, amount_ex_vat_ore, vat_ore = 0) =>
  ({ status: 'issued', invoice_date, amount_ex_vat_ore, vat_ore, is_credit_note: false, is_credited: false });
const pay = (kind, year, ore) => ({ row: 2, date: '2026-12-01', ore, kind, year });
const base = { invoices: [], expenseRows: [], balances: [], taxPayments: [], today: TODAY };

test('konstanten är 206 promille', () => assert.equal(CORPORATE_TAX_PERMILLE, 206));

test('huvudfallet: moms och bolagsskatt dras av saldot', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2026-03-10', 10_000_000, 2_500_000)],
    balances: [{ row: 2, date: '2026-12-01', ore: 30_000_000 }],
    taxPayments: [pay('preliminarskatt', 2026, 500_000)],
  });
  assert.deepEqual(m.vat, [{ year: 2026, label: '2026', owedOre: 2_500_000, paidOre: 0, remainingOre: 2_500_000 }]);
  assert.deepEqual(m.tax, [{ year: 2026, label: '2026', resultOre: 10_000_000, estimatedOre: 2_060_000, paidOre: 500_000, remainingOre: 1_560_000 }]);
  assert.equal(m.freeOre, 25_940_000);
  assert.equal(m.stale, false);
  assert.deepEqual(m.balance, { date: '2026-12-01', ore: 30_000_000 });
});

test('betald moms ger ingen momsrad', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2026-03-10', 10_000_000, 2_500_000)],
    taxPayments: [pay('moms', 2026, 2_500_000)],
  });
  assert.deepEqual(m.vat, []);
});

test('negativt resultat ger ingen skatterad', () => {
  const m = companyMoney({ ...base, expenseRows: costs(['2026-02-01', 'Leverantör AB', 125, 25]) });
  assert.deepEqual(m.tax, []);
});

test('skatt räknas för 2025 men inte för 2024', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2024-03-10', 1_000_000), inv('2025-03-10', 1_000_000)],
  });
  assert.deepEqual(m.tax.map((t) => t.year), [2025]);
  assert.equal(m.tax[0].estimatedOre, 206_000);
});

test('ett år med box49 < 0 ger ingen momsrad och ändrar inte freeOre', () => {
  const m = companyMoney({
    ...base,
    expenseRows: costs(['2025-02-01', 'Leverantör AB', 12500, 25]),
    balances: [{ row: 2, date: '2026-12-01', ore: 1_000_000 }],
  });
  assert.deepEqual(m.vat, []);
  assert.equal(m.freeOre, 1_000_000);
});

test('stale: 31 dagar är inte gammalt, 32 är det', () => {
  const at = (date) => companyMoney({ ...base, balances: [{ row: 2, date, ore: 0 }] }).stale;
  assert.equal(at('2026-11-10'), false);
  assert.equal(at('2026-11-09'), true);
});

test('inget saldo ger freeOre null, men moms och skatt räknas', () => {
  const m = companyMoney({ ...base, invoices: [inv('2026-03-10', 10_000_000, 2_500_000)] });
  assert.equal(m.balance, null);
  assert.equal(m.freeOre, null);
  assert.equal(m.stale, false);
  assert.equal(m.vat.length, 1);
  assert.equal(m.tax.length, 1);
});

test('två saldon med samma datum: raden längst ned gäller; senare datum vinner; framtida används inte', () => {
  const m = companyMoney({
    ...base,
    balances: [
      { row: 2, date: '2026-12-01', ore: 100 },
      { row: 3, date: '2026-12-01', ore: 200 },
      { row: 4, date: '2026-11-20', ore: 300 },
      { row: 5, date: '2026-12-20', ore: 400 },
    ],
  });
  assert.deepEqual(m.balance, { date: '2026-12-01', ore: 200 });
});

test('momsår går från tidigaste året med data', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2025-05-01', 1_000_000, 250_000), inv('2026-05-01', 1_000_000, 100_000)],
  });
  assert.deepEqual(m.vat.map((v) => [v.year, v.remainingOre]), [[2025, 250_000], [2026, 100_000]]);
});

const BAL = ['Datum', 'Saldo'];
test('parseBalanceSheet: kronor som text, negativt och noll', () => {
  const r = parseBalanceSheet([BAL, ['2026-12-01', '300 000,00 kr'], ['2026-12-02', '-1 500'], ['2026-12-03', 0]], TODAY);
  assert.deepEqual(r.rows.map((x) => x.ore), [30_000_000, -150_000, 0]);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.rows[0], { row: 2, date: '2026-12-01', ore: 30_000_000 });
});

test('parseBalanceSheet: framtida datum och felaktiga värden hamnar i problems', () => {
  const r = parseBalanceSheet([BAL, ['2026-12-12', 100], ['2026-12-01', 'abc'], ['nej', 5]], TODAY);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.problems, [
    { row: 2, message: 'Datumet ligger efter idag.' },
    { row: 3, message: 'Saldo saknas eller är inte ett tal.' },
    { row: 4, message: 'Datum saknas eller är ogiltigt.' },
  ]);
});

const TAX = ['Datum', 'Belopp', 'Avser', 'År'];
test('parseTaxSheet: Avser och År', () => {
  const r = parseTaxSheet([TAX, ['2026-12-01', 100, '  MOMS ', '2026'], ['2026-12-01', 100, 'preliminärskatt', 2026], ['2026-12-01', -50, 'Bolagsskatt', 2025]]);
  assert.deepEqual(r.rows.map((x) => [x.kind, x.year, x.ore]), [['moms', 2026, 10000], ['preliminarskatt', 2026, 10000], ['bolagsskatt', 2025, -5000]]);
  assert.deepEqual(r.problems, []);
});

test('parseTaxSheet: felmeddelanden, första felet per rad', () => {
  const r = parseTaxSheet([TAX,
    ['2026-12-01', 100, 'Moms', '26'],
    ['2026-12-01', 0, 'Moms', 2026],
    ['2026-12-01', 100, 'Annat', 2026],
    ['x', 'y', 'z', 'w'],
  ]);
  assert.deepEqual(r.problems, [
    { row: 2, message: 'År ska vara fyra siffror.' },
    { row: 3, message: 'Belopp saknas, är inte ett tal eller är 0.' },
    { row: 4, message: 'Avser ska vara Moms, Preliminärskatt eller Bolagsskatt.' },
    { row: 5, message: 'Datum saknas eller är ogiltigt.' },
  ]);
});

test('parseTaxSheet: saknade rubriker', () => {
  assert.deepEqual(parseTaxSheet([['Datum', 'Belopp']]).missingHeaders, ['Avser', 'År']);
});

// Skattebetalningar och saldots datum
const BALD = [{ row: 2, date: '2026-12-01', ore: 30_000_000 }];
const withPay = (date, ore, balances = BALD) => companyMoney({
  ...base,
  invoices: [inv('2026-03-10', 10_000_000, 2_500_000)],
  balances,
  taxPayments: [{ row: 2, date, ore, kind: 'preliminarskatt', year: 2026 }],
});

test('en betalning dagen efter saldots datum ändrar inte freeOre', () => {
  const none = companyMoney({ ...base, invoices: [inv('2026-03-10', 10_000_000, 2_500_000)], balances: BALD });
  const m = withPay('2026-12-02', 1_000_000);
  assert.equal(m.freeOre, none.freeOre);
  assert.equal(m.tax[0].paidOre, 0);
  assert.equal(m.paymentsAfterBalance, true);
});

test('en betalning på saldots datum sänker det som återstår', () => {
  const none = companyMoney({ ...base, invoices: [inv('2026-03-10', 10_000_000, 2_500_000)], balances: BALD });
  const m = withPay('2026-12-01', 1_000_000);
  assert.equal(m.tax[0].paidOre, 1_000_000);
  assert.equal(m.freeOre, none.freeOre + 1_000_000);
  assert.equal(m.paymentsAfterBalance, false);
});

test('utan saldo räknas alla betalningar, även sent daterade', () => {
  const m = withPay('2027-01-12', 1_000_000, []);
  assert.equal(m.tax[0].paidOre, 1_000_000);
  assert.equal(m.paymentsAfterBalance, false);
});

test('en moms-betalning efter saldots datum räknas inte i momsraden', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2026-03-10', 10_000_000, 2_500_000)],
    balances: BALD,
    taxPayments: [{ row: 2, date: '2026-12-05', ore: 2_500_000, kind: 'moms', year: 2026 }],
  });
  assert.equal(m.vat[0].paidOre, 0);
  assert.equal(m.paymentsAfterBalance, true);
});

test('Avser Bolagsskatt räknas som betald bolagsskatt', () => {
  const m = companyMoney({ ...base, invoices: [inv('2025-03-10', 1_000_000)], taxPayments: [pay('bolagsskatt', 2025, 100_000)] });
  assert.equal(m.tax[0].paidOre, 100_000);
  assert.equal(m.tax[0].remainingOre, 106_000);
});

test('bolagsskatt för ett år äldre än förra året ignoreras', () => {
  const m = companyMoney({ ...base, invoices: [inv('2024-03-10', 1_000_000)], taxPayments: [pay('bolagsskatt', 2024, 100_000)] });
  assert.deepEqual(m.tax, []);
});

test('ett överbetalt år ger ingen rad och ingen kredit', () => {
  const m = companyMoney({
    ...base,
    invoices: [inv('2025-03-10', 1_000_000)],
    balances: BALD,
    taxPayments: [pay('bolagsskatt', 2025, 500_000)],
  });
  assert.deepEqual(m.tax, []);
  assert.equal(m.freeOre, 30_000_000);
});

test('en negativ betalning (återbetalning) höjer det som återstår', () => {
  const m = companyMoney({ ...base, invoices: [inv('2025-03-10', 1_000_000)], taxPayments: [pay('bolagsskatt', 2025, -50_000)] });
  assert.equal(m.tax[0].paidOre, -50_000);
  assert.equal(m.tax[0].remainingOre, 256_000);
});

test('negativ moms (återbetalningsår) ger ingen momsrad', () => {
  const m = companyMoney({ ...base, expenseRows: costs(['2026-02-01', 'Leverantör AB', 12500, 25]) });
  assert.deepEqual(m.vat, []);
});
