import test from 'node:test';
import assert from 'node:assert/strict';
import { GOALS_HEADERS, parseGoalsSheet, goalForYear, yearForecast, occupancy } from '../../js/core/forecast.js';
import { parseExpenseSheet } from '../../js/core/expenses.js';
import { divRound } from '../../js/core/math.js';

const TODAY = '2026-12-11';
const entry = (date, minutes, state, rateOre = 100000) =>
  ({ date, minutes, state, rateOre, customerId: 1, customerName: 'Kund AB', projectId: 1 });
const entries = () => [
  entry('2025-12-15', 480, 'billed'),
  entry('2026-11-10', 480, 'billed'),
  entry('2026-11-17', 480, 'billed'),
  entry('2026-11-24', 480, 'unbilled'),
  entry('2026-12-01', 480, 'unbilled'),
  entry('2026-12-08', 240, 'draft'),
];
const invoices = () => [
  { status: 'issued', invoice_date: '2026-11-30', amount_ex_vat_ore: 1600000, vat_ore: 400000, is_credit_note: false, is_credited: false },
];
const expenseRows = () => parseExpenseSheet([
  ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats'],
  ['2026-11-15', 'Leverantör AB', 5000, 25],
]).rows;
const run = (over = {}) => yearForecast({
  entries: entries(), invoices: invoices(), expenseRows: expenseRows(), goal: null, today: TODAY, ...over,
});
const goal = (over = {}) => ({ revenueOre: 6000000, weekMinutes: 2100, daysOffLeft: null, prelimMonthOre: 100000, ...over });

test('utan mål', () => {
  const f = run();
  assert.equal(f.year, 2026);
  assert.equal(f.workedOre, 3600000);
  assert.equal('invoicedOre' in f, false);
  assert.equal(f.notInvoicedOre, 2000000);
  assert.deepEqual(f.rest, { days: 11, minutesPerDay: 96, hoursFrom: 'recent', rateOre: 100000, ore: 1760000, reason: 'ok' });
  assert.equal(f.revenueOre, 3600000 + 1760000);
  assert.equal(f.costOre, 400000);
  assert.equal(f.resultOre, 4960000);
  assert.equal(f.taxOre, 1021760);
  assert.equal(f.goalRevenueOre, null);
  assert.equal(f.goalPercent, null);
  assert.equal(f.prelimYearOre, null);
  assert.equal(f.prelimDiffOre, null);
});

test('med mål', () => {
  const f = run({ goal: goal() });
  assert.equal(f.rest.minutesPerDay, 420);
  assert.equal(f.rest.hoursFrom, 'goal');
  assert.equal(f.rest.ore, 7700000);
  assert.equal(f.goalRevenueOre, 6000000);
  assert.equal(f.goalPercent, divRound((3600000 + 7700000) * 100, 6000000));
  assert.equal(f.prelimYearOre, 1200000);
  assert.equal(f.prelimDiffOre, f.taxOre - 1200000);
});

test('lediga dagar kvar', () => {
  const a = run({ goal: goal({ weekMinutes: null, daysOffLeft: 3 }) });
  assert.equal(a.rest.days, 8);
  assert.equal(a.rest.ore, 1280000);
  const b = run({ goal: goal({ weekMinutes: null, daysOffLeft: 20 }) });
  assert.equal(b.rest.days, 0);
  assert.equal(b.rest.ore, 0);
});

test('årets sista dag ger inga dagar kvar', () => {
  assert.equal(run({ today: '2026-12-31' }).rest.days, 0);
});

test('poster utan pris ger no_rate utan NaN', () => {
  const f = run({ entries: entries().map((e) => ({ ...e, rateOre: null })) });
  assert.equal(f.rest.reason, 'no_rate');
  assert.equal(f.rest.rateOre, null);
  assert.equal(f.rest.ore, 0);
  assert.equal(f.notInvoicedOre, 0);
  assert.equal(f.workedOre, 0);
  assert.ok(!JSON.stringify(f).includes('NaN') && Object.values(f).every((v) => v === null || typeof v === 'object' || Number.isFinite(v)));
});

test('inga poster de senaste veckorna och inget mål ger no_hours', () => {
  const f = run({ entries: [entry('2026-03-02', 480, 'billed')] });
  assert.equal(f.rest.reason, 'no_hours');
  assert.equal(f.rest.ore, 0);
});

test('negativt resultat ger ingen skatt', () => {
  const f = run({ entries: [], invoices: [], expenseRows: expenseRows() });
  assert.ok(f.resultOre < 0);
  assert.equal(f.taxOre, 0);
});

test('I2: poster efter idag räknas inte', () => {
  const base = run();
  const f = run({ entries: [...entries(), entry('2026-12-21', 480, 'unbilled', 500000)] });
  assert.equal(f.workedOre, base.workedOre);
  assert.equal(f.notInvoicedOre, base.notInvoicedOre);
  assert.equal(f.rest.rateOre, base.rest.rateOre);
  assert.equal(f.revenueOre, base.revenueOre);
});

test('I1: intäkt räknas på arbetsdatum, fakturor påverkar inte', () => {
  const base = run();
  assert.equal(run({ entries: [...entries(), entry('2025-12-20', 480, 'billed')] }).revenueOre, base.revenueOre);
  const more = [...invoices(), { status: 'issued', invoice_date: '2026-12-05', amount_ex_vat_ore: 900000, vat_ore: 225000, is_credit_note: false, is_credited: false }];
  assert.equal(run({ invoices: more }).revenueOre, base.revenueOre);
});

test('T2-1: poster utan pris påverkar inte snittpriset', () => {
  const f = run({ entries: [entry('2026-03-02', 480, 'billed', 100000), entry('2026-03-03', 480, 'billed', null)] });
  assert.equal(f.rest.rateOre, 100000);
});

test('M1: timmar per dag de senaste veckorna delas på arbetsdagar i de fyra veckorna', () => {
  assert.equal(run().rest.minutesPerDay, 96);
  // 2027-01-08: veckorna 2026-12-07 .. 2027-01-03, fyra lediga dagar -> 16 arbetsdagar
  const days = [];
  for (let d = new Date(Date.UTC(2026, 11, 7)); d <= new Date(Date.UTC(2027, 0, 3)); d = new Date(d.getTime() + 86400000)) {
    const dow = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'].includes(iso)) days.push(entry(iso, 480, 'billed'));
  }
  assert.equal(days.length, 16);
  const f = run({ entries: days, today: '2027-01-08' });
  assert.equal(f.rest.minutesPerDay, 480);
});

test('M2: poster utan pris höjer inte timmar per dag', () => {
  const f = run({ entries: [...entries(), entry('2026-11-11', 480, 'unbilled', null), entry('2026-11-12', 480, 'unbilled', null)] });
  assert.equal(f.rest.minutesPerDay, 96);
});

test('occupancy', () => {
  const o = occupancy({ entries: entries(), today: TODAY, goal: null });
  assert.equal(o.start, '2026-11-10');
  assert.equal(o.workedMinutes, 2160);
  assert.equal(o.possibleMinutes, 24 * 480);
  assert.equal(o.percent, divRound(216000, 11520));
  assert.equal(o.recentWeekMinutes, 480);
  assert.equal(o.goalWeekMinutes, null);
  assert.equal(occupancy({ entries: entries(), today: TODAY, goal: goal() }).goalWeekMinutes, 2100);
});

test('occupancy utan tid i år', () => {
  const o = occupancy({ entries: [entry('2025-12-15', 480, 'billed')], today: TODAY, goal: null });
  assert.equal(o.start, null);
  assert.equal(o.percent, null);
  assert.equal(o.workedMinutes, 0);
});

test('occupancy: första posten på en lördag samma dag som today', () => {
  const o = occupancy({ entries: [entry('2026-12-12', 480, 'unbilled')], today: '2026-12-12', goal: null });
  assert.equal(o.possibleMinutes, 0);
  assert.equal(o.percent, null);
});

const GH = ['År', 'Intäktsmål', 'Timmar per vecka', 'Lediga dagar kvar', 'Preliminärskatt per månad'];

test('parseGoalsSheet: text och tal ger samma värden', () => {
  const a = parseGoalsSheet([GH, [2026, '1 200 000 kr', '37,5', '5', 8000]]);
  assert.deepEqual(a.rows, [{ row: 2, year: 2026, revenueOre: 120000000, weekMinutes: 2250, daysOffLeft: 5, prelimMonthOre: 800000 }]);
  assert.deepEqual(a.problems, []);
  const b = parseGoalsSheet([GH, ['2027', 1200000, 35, 0, 0]]);
  assert.deepEqual(b.rows, [{ row: 2, year: 2027, revenueOre: 120000000, weekMinutes: 2100, daysOffLeft: 0, prelimMonthOre: 0 }]);
});

test('parseGoalsSheet: bara År ger null och inga fel', () => {
  const r = parseGoalsSheet([['År'], [2026]]);
  assert.deepEqual(r.rows, [{ row: 2, year: 2026, revenueOre: null, weekMinutes: null, daysOffLeft: null, prelimMonthOre: null }]);
  assert.deepEqual(r.problems, []);
});

test('parseGoalsSheet: ogiltiga värden', () => {
  const bad = (cells) => parseGoalsSheet([GH, [2026, ...cells]]);
  const one = (cells) => { const r = bad(cells); assert.equal(r.rows.length, 1); return r; };
  let r = one(['många', null, null, null]);
  assert.equal(r.rows[0].revenueOre, null);
  assert.deepEqual(r.problems, [{ row: 2, message: 'Intäktsmål ska vara ett belopp större än 0.' }]);
  r = one([0, null, null, null]);
  assert.deepEqual(r.problems.map((p) => p.message), ['Intäktsmål ska vara ett belopp större än 0.']);
  r = one([null, 0, null, null]);
  assert.equal(r.rows[0].weekMinutes, null);
  assert.deepEqual(r.problems.map((p) => p.message), ['Timmar per vecka ska vara ett tal större än 0 och högst 80.']);
  r = one([null, 81, null, null]);
  assert.deepEqual(r.problems.map((p) => p.message), ['Timmar per vecka ska vara ett tal större än 0 och högst 80.']);
  r = one([null, null, '2,5', null]);
  assert.equal(r.rows[0].daysOffLeft, null);
  assert.deepEqual(r.problems.map((p) => p.message), ['Lediga dagar kvar ska vara ett heltal från 0 till 260.']);
  r = one([null, null, 261, null]);
  assert.equal(r.problems.length, 1);
  r = one([null, null, null, -1]);
  assert.equal(r.rows[0].prelimMonthOre, null);
  assert.deepEqual(r.problems.map((p) => p.message), ['Preliminärskatt per månad ska vara ett belopp, 0 eller mer.']);
});

test('parseGoalsSheet: felaktigt år används inte', () => {
  const r = parseGoalsSheet([GH, ['26', 100, 35, 0, 0]]);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.problems, [{ row: 2, message: 'År ska vara fyra siffror.' }]);
});

test('parseGoalsSheet: rubriken År saknas', () => {
  assert.deepEqual(parseGoalsSheet([['Intäktsmål'], [1]]).missingHeaders, ['År']);
  assert.deepEqual(GOALS_HEADERS, ['År']);
});

test('goalForYear ger sista raden eller null', () => {
  const rows = [{ row: 2, year: 2026 }, { row: 3, year: 2025 }, { row: 4, year: 2026 }];
  assert.equal(goalForYear(rows, 2026).row, 4);
  assert.equal(goalForYear(rows, 2030), null);
});
