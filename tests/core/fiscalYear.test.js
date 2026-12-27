import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FISCAL_ERRORS, fiscalYearError, fiscalYearOf, fiscalYearsUntil, dateInPeriod, monthsBetween, fiscalMonths, wholeMonths,
} from '../../js/core/fiscalYear.js';
import { resultForYear, resultByMonth, resultCards } from '../../js/core/result.js';
import { vatReport } from '../../js/core/vat.js';
import { companyMoney } from '../../js/core/companyMoney.js';
import { yearForecast, occupancy } from '../../js/core/forecast.js';
import { parseExpenseSheet, checkExpenses } from '../../js/core/expenses.js';

// Påhittade räkenskapsår: ett kort första år till februari och ett förlängt till december.
const FEB = { start: '2026-11-10', end: '2027-02-28' };
const DEC = { start: '2026-11-10', end: '2027-12-31' };
const inv = (invoice_date, amount_ex_vat_ore) => ({ status: 'issued', invoice_date, amount_ex_vat_ore, vat_ore: amount_ex_vat_ore / 4 });
const costs = (...rows) => checkExpenses(parseExpenseSheet([
  ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Kategori', 'Kvitto'], ...rows.map((r) => [...r, 'Övrigt', '']),
]).rows, [], '2027-12-31').rows;

test('utan inställning gäller kalenderåret', () => {
  assert.deepEqual(fiscalYearOf(null, '2026-12-03'), {
    from: '2026-01-01', to: '2026-12-31', start: '2026-01-01', endYear: 2026, first: false, calendar: true, label: '2026',
  });
  assert.deepEqual(fiscalYearsUntil(null, '2026-12-03', 2024).map((y) => y.label), ['2024', '2025', '2026']);
});

test('första räkenskapsåret till februari, och sedan tolv månader i taget med skottår', () => {
  const at = (date) => fiscalYearOf(FEB, date);
  assert.equal(at('2027-01-01').label, '2026-11-10 – 2027-02-28');
  assert.equal(at('2027-02-28').first, true);
  assert.equal(at('2027-03-01').label, '2027-03-01 – 2028-02-29');
  assert.equal(at('2028-03-01').label, '2028-03-01 – 2029-02-28');
  assert.deepEqual(fiscalYearsUntil(FEB, '2028-03-01').map((y) => y.endYear), [2027, 2028, 2029]);
  // Datum före bolagets start hör till det första räkenskapsåret.
  assert.equal(at('2026-09-01').first, true);
  assert.equal(dateInPeriod('2026-09-01', at('2026-12-01')), true);
});

test('efter ett förlängt första år till december följer vanliga kalenderår', () => {
  assert.equal(fiscalYearOf(DEC, '2027-01-01').label, '2026-11-10 – 2027-12-31');
  const next = fiscalYearOf(DEC, '2028-05-01');
  assert.deepEqual([next.label, next.calendar, next.first], ['2028', true, false]);
});

test('fiscalYearError: båda datumen, ordning, månadsslut och högst 18 månader', () => {
  assert.equal(fiscalYearError(null, null), null);
  assert.equal(fiscalYearError('2026-11-10', '2027-02-28'), null);
  assert.equal(fiscalYearError('2026-07-01', '2027-12-31'), null);
  assert.equal(fiscalYearError('2026-11-10', null), FISCAL_ERRORS.both);
  assert.equal(fiscalYearError('2027-03-01', '2027-02-28'), FISCAL_ERRORS.order);
  assert.equal(fiscalYearError('2026-11-10', '2027-02-27'), FISCAL_ERRORS.monthEnd);
  assert.equal(fiscalYearError('2026-11-10', '2028-02-28'), FISCAL_ERRORS.monthEnd);
  assert.equal(fiscalYearError('2026-06-30', '2027-12-31'), FISCAL_ERRORS.long);
});

test('dateInPeriod, månader och hela månader', () => {
  assert.equal(dateInPeriod('2027-02-28', { from: '2027-02-01', to: '2027-02-28' }), true);
  assert.equal(dateInPeriod('2027-03-01', { to: '2027-02-28' }), false);
  assert.equal(dateInPeriod(null, { to: '2027-02-28' }), false);
  assert.deepEqual(monthsBetween('2026-11-10', '2027-02-28'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  const feb = fiscalYearOf(FEB, '2027-01-10');
  assert.deepEqual(fiscalMonths(feb, ['2026-10-05', '2027-05-01', null], '2027-01-10'), ['2026-10', '2026-11', '2026-12', '2027-01']);
  assert.equal(wholeMonths(feb), 3);
  assert.equal(wholeMonths(fiscalYearOf(DEC, '2027-01-10')), 13);
  assert.equal(wholeMonths(fiscalYearOf(null, '2027-01-10')), 12);
});

test('resultatet börjar inte om vid årsskiftet, och månaderna summerar till årets resultat', () => {
  const invoices = [inv('2026-12-05', 1_000_000), inv('2027-01-05', 500_000), inv('2027-03-05', 9_900_000)];
  const rows = costs(['2026-10-01', 'Leverantör AB', 125, 25], ['2027-02-01', 'Leverantör AB', 250, 25]);
  const fy = fiscalYearOf(FEB, '2027-02-10');
  assert.deepEqual(resultForYear(invoices, rows, fy), { revenueOre: 1_500_000, costOre: 30_000, resultOre: 1_470_000 });
  assert.equal(resultCards(invoices, rows, '2027-02-10', fy).resultYearOre, 1_470_000);
  const months = resultByMonth(invoices, rows, '2027-02-10', fy);
  assert.deepEqual(months.map((m) => m.month), ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
  assert.equal(months.reduce((t, m) => t + m.resultOre, 0), 1_470_000);
});

test('momsen räknas för hela räkenskapsåret och månaderna summerar till ruta 49', () => {
  const invoices = [inv('2026-12-05', 1_000_000), inv('2027-01-05', 500_000), inv('2027-03-05', 9_900_000)];
  const r = vatReport(invoices, costs(['2026-10-01', 'Leverantör AB', 125, 25]), fiscalYearOf(FEB, '2027-01-10'));
  assert.deepEqual([r.box05, r.box10, r.box48, r.box49], [1_500_000, 375_000, 2_500, 372_500]);
  assert.equal(r.months.at(-1).month, '2027-02');
  assert.equal(r.months.reduce((t, m) => t + m.netOre, 0), r.box49);
});

test('Pengar i bolaget: skatt och moms per räkenskapsår, och betalningar med år 2026 hör till det första', () => {
  const pay = (kind, year, ore) => ({ date: '2027-01-02', kind, year, ore });
  const m = companyMoney({
    invoices: [inv('2026-12-05', 1_000_000), inv('2027-01-05', 1_000_000), inv('2027-03-05', 400_000)], expenseRows: [],
    balances: [{ date: '2027-03-10', ore: 5_000_000 }], today: '2027-03-10', fiscalSetting: FEB,
    taxPayments: [pay('preliminarskatt', 2026, 12_000), pay('preliminarskatt', 2027, 100_000), pay('moms', 2027, 500_000)],
  });
  assert.deepEqual(m.tax, [
    { year: 2027, label: '2026-11-10 – 2027-02-28', resultOre: 2_000_000, estimatedOre: 412_000, paidOre: 112_000, remainingOre: 300_000 },
    { year: 2028, label: '2027-03-01 – 2028-02-29', resultOre: 400_000, estimatedOre: 82_400, paidOre: 0, remainingOre: 82_400 },
  ]);
  assert.deepEqual(m.vat.map((v) => [v.year, v.remainingOre]), [[2028, 100_000]]);
  assert.equal(m.freeOre, 5_000_000 - 300_000 - 82_400 - 100_000);
});

test('prognosen räknar till räkenskapsårets slut och preliminärskatten för rätt antal månader', () => {
  const entry = (date) => ({ date, minutes: 480, projectId: 1, customerId: 1, customerName: 'Kund AB', rateOre: 100_000, state: 'unbilled' });
  const goal = { revenueOre: null, weekMinutes: 2400, daysOffLeft: null, prelimMonthOre: 10_000 };
  const input = { entries: [entry('2026-12-01'), entry('2027-02-24'), entry('2027-03-01')], invoices: [], expenseRows: [], goal, today: '2027-02-24' };
  const f = yearForecast({ ...input, fiscalYear: fiscalYearOf(FEB, '2027-02-24') });
  assert.equal(f.workedOre, 1_600_000);
  assert.equal(f.rest.days, 2); // torsdag 25 och fredag 26 februari
  assert.equal(f.revenueOre, 3_200_000);
  assert.deepEqual([f.prelimMonths, f.prelimYearOre], [3, 30_000]);
  assert.equal(yearForecast({ ...input, fiscalYear: fiscalYearOf(DEC, '2027-02-24') }).prelimYearOre, 130_000);
  assert.equal(occupancy({ ...input, fiscalYear: fiscalYearOf(FEB, '2027-02-24') }).start, '2026-12-01');
});
