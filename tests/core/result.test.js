import test from 'node:test';
import assert from 'node:assert/strict';
import { resultByMonth, resultCards, resultForYear } from '../../js/core/result.js';
import { parseExpenseSheet } from '../../js/core/expenses.js';

const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats'];
const costs = (...data) => parseExpenseSheet([HEADER, ...data]).rows;
const inv = (status, invoice_date, amount_ex_vat_ore, extra = {}) =>
  ({ status, invoice_date, amount_ex_vat_ore, is_credit_note: false, is_credited: false, ...extra });

test('intäkt per månad räknar utfärdade, betalda och kreditfakturor på fakturadatum, inte utkast', () => {
  const invoices = [
    inv('issued', '2026-11-30', 100000),
    inv('paid', '2026-12-01', 200000),
    inv('issued', '2026-12-02', 50000, { is_credited: true }),
    inv('issued', '2026-12-03', -30000, { is_credit_note: true }),
    inv('draft', null, 999999),
    inv('draft', '2026-12-04', 999999),
    inv('paid', '2025-12-04', 777777),
  ];
  const months = resultByMonth(invoices, [], '2026-12-05');
  assert.equal(months.length, 12);
  assert.equal(months[10].revenueOre, 100000);
  assert.equal(months[11].revenueOre, 200000 + 50000 - 30000);
  assert.equal(months[0].revenueOre, 0);
  assert.deepEqual(months[0], { month: '2026-01', revenueOre: 0, costOre: 0, resultOre: 0 });
});

test('en månad med bara kreditfaktura ger negativ intäkt och negativt resultat', () => {
  const invoices = [inv('issued', '2026-03-10', -80000, { is_credit_note: true })];
  const rows = costs(['2026-03-05', 'Leverantör AB', 125, 25]);
  const march = resultByMonth(invoices, rows, '2026-12-05')[2];
  assert.deepEqual(march, { month: '2026-03', revenueOre: -80000, costOre: 10000, resultOre: -90000 });
});

test('resultCards: resultat = intäkter − kostnader i år; errorCount räknar felrader', () => {
  const invoices = [
    inv('paid', '2026-02-01', 500000),
    inv('issued', '2026-12-31', 100000),
    inv('draft', '2026-02-02', 900000),
    inv('paid', '2025-12-31', 300000),
  ];
  const rows = costs(
    ['2026-02-01', 'Leverantör AB', 125, 25],
    ['2026-12-31', 'Leverantör AB', 250, 25],   // framtida datum räknas i året
    ['2025-12-31', 'Leverantör AB', 1000, 25],
    ['', 'Leverantör AB', 100, 25],             // fel, vilket datum som helst
    ['2026-02-03', 'Leverantör AB', 100, 13],   // fel
  );
  assert.deepEqual(resultCards(invoices, rows, '2026-12-05'), {
    revenueYearOre: 600000, costYearOre: 10000 + 20000, resultYearOre: 600000 - 30000, errorCount: 2,
  });
});

test('januari ger en månad; december ger tolv', () => {
  assert.equal(resultByMonth([], [], '2026-01-15').length, 1);
  assert.equal(resultByMonth([], [], '2026-01-15')[0].month, '2026-01');
  assert.equal(resultByMonth([], [], '2026-12-05').length, 12);
  assert.equal(resultByMonth([], [], '2026-12-05')[11].month, '2026-12');
});

test('resultForYear ger samma som resultCards för innevarande år, och rätt värden för 2025', () => {
  const invoices = [inv('paid', '2026-02-01', 500000), inv('paid', '2025-12-31', 300000), inv('draft', '2025-05-01', 900000)];
  const rows = costs(['2026-02-01', 'Leverantör AB', 125, 25], ['2025-12-31', 'Leverantör AB', 1000, 25]);
  const cards = resultCards(invoices, rows, '2026-12-05');
  assert.deepEqual(resultForYear(invoices, rows, '2026'),
    { revenueOre: cards.revenueYearOre, costOre: cards.costYearOre, resultOre: cards.resultYearOre });
  assert.deepEqual(resultForYear(invoices, rows, '2025'), { revenueOre: 300000, costOre: 80000, resultOre: 220000 });
});
