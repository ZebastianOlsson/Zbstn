import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entryState, countsAsPaidIn, dashboardCards, toInvoice, weeklyHours, monthlyHours, perCustomer,
} from '../../js/core/dashboard.js';

const KUND = { customerId: 1, customerName: 'Kund AB' };
const EXEMPEL = { customerId: 2, customerName: 'Exempelkund AB' };
const entry = (date, minutes, extra = {}) => ({
  date, minutes, projectId: 1, rateOre: 90_000, state: 'unbilled', ...KUND, ...extra,
});
const invoice = (extra = {}) => ({
  id: 1, customer_id: 1, customer_name: 'Kund AB', status: 'issued', is_credit_note: false, is_credited: false,
  original_paid: false, due_date: '2026-12-31', paid_date: null, refunded_date: null, total_ore: 100_000, ...extra,
});
const sum = (list, key) => list.reduce((s, x) => s + x[key], 0);

test('entryState', () => {
  assert.equal(entryState(null, null), 'unbilled');
  assert.equal(entryState(null, 'draft'), 'unbilled');
  assert.equal(entryState(5, 'draft'), 'draft');
  assert.equal(entryState(5, 'issued'), 'billed');
  assert.equal(entryState(5, 'paid'), 'billed');
});

test('vecka och månad med jämförelse, idag en måndag', () => {
  const entries = [
    entry('2026-11-30', 60), entry('2026-12-06', 30), // v49 (idag är måndag, söndagen är i samma vecka, men i december)
    entry('2026-11-29', 120), entry('2026-11-23', 240), // v48 (söndag och måndag)
    entry('2026-11-22', 480), // v47, november
    entry('2026-10-31', 999), // oktober
  ];
  const c = dashboardCards(entries, [], '2026-11-30');
  assert.equal(c.weekMinutes, 90);
  assert.equal(c.prevWeekMinutes, 360);
  assert.equal(c.monthMinutes, 60 + 120 + 240 + 480);
  assert.equal(c.prevMonthMinutes, 999);
});

test('veckogränser: söndag hör till veckan som slutar, måndag till nästa', () => {
  const entries = [entry('2026-12-06', 10), entry('2026-12-07', 20), entry('2026-11-29', 40), entry('2026-11-30', 80)];
  const c = dashboardCards(entries, [], '2026-12-02');
  assert.equal(c.weekMinutes, 10 + 80);
  assert.equal(c.prevWeekMinutes, 40);
});

test('vecka 1 som börjar i december', () => {
  const entries = [
    entry('2025-12-28', 5), // v52 2025
    entry('2025-12-29', 60), entry('2025-12-31', 120), entry('2026-01-01', 30), // v1 2026
    entry('2026-01-05', 700), // v2
  ];
  const c = dashboardCards(entries, [], '2026-01-01');
  assert.equal(c.weekMinutes, 210);
  assert.equal(c.prevWeekMinutes, 5);
  assert.equal(c.monthMinutes, 30 + 700);
  assert.equal(c.prevMonthMinutes, 60 + 120 + 5);
});

test('förra veckan över årsskiftet 53 -> 1 och förra månaden i december', () => {
  const entries = [entry('2026-12-30', 90), entry('2027-01-04', 15)];
  const c = dashboardCards(entries, [], '2027-01-04');
  assert.equal(c.weekMinutes, 15);
  assert.equal(c.prevWeekMinutes, 90);
  assert.equal(c.prevMonthMinutes, 90);
});

test('ofakturerat räknas per kund, månad och projekt med lineAmount', () => {
  // Projekt 1 har eget pris 1 000 kr/h, projekt 2 saknar pris och får kundens 900 kr/h.
  const entries = [
    entry('2026-11-02', 240, { projectId: 1, rateOre: 100_000 }),
    entry('2026-11-03', 200, { projectId: 1, rateOre: 100_000 }), // 7 h 20 min på projektet
    entry('2026-11-04', 61, { projectId: 2, rateOre: 90_000 }),
  ];
  const c = dashboardCards(entries, [], '2026-11-30');
  // 440 min * 1000 kr/h = 7 333,33 kr -> 733 333 öre; 61 min * 900 kr/h = 915 kr -> 91 500 öre
  assert.equal(c.unbilledMinutes, 501);
  assert.equal(c.unbilledOre, 733_333 + 91_500);
  assert.deepEqual(toInvoice(entries), [
    { customerId: 1, customerName: 'Kund AB', month: '2026-11', minutes: 501, amountOre: 733_333 + 91_500 },
  ]);
});

test('avrundning görs per projekt och pris, inte på summan', () => {
  // 1 min * 1 000 kr/h = 1 666,67 öre -> 1 667; två projekt ger 2 * 1 667, tillsammans 2 min -> 3 333.
  const entries = [entry('2026-11-02', 1, { projectId: 1, rateOre: 100_000 }), entry('2026-11-02', 1, { projectId: 2, rateOre: 100_000 })];
  assert.equal(toInvoice(entries)[0].amountOre, 2 * 1667);
  // Samma projekt men olika pris ger två rader.
  const split = [entry('2026-11-02', 1, { rateOre: 100_000 }), entry('2026-11-03', 1, { rateOre: 100_000 })];
  assert.equal(toInvoice(split)[0].amountOre, 3333);
});

test('prisfallback: samma projekt med två priser blir två rader som i previewTotals', () => {
  const entries = [entry('2026-11-02', 60, { rateOre: 100_000 }), entry('2026-11-03', 60, { rateOre: 90_000 })];
  assert.equal(toInvoice(entries)[0].amountOre, 190_000);
});

test('toInvoice delar på kund och månad och sorterar på månad, sedan kundnamn', () => {
  const entries = [
    entry('2026-11-30', 60), entry('2026-10-31', 60, EXEMPEL), entry('2026-10-01', 60),
    entry('2026-11-01', 60, EXEMPEL), entry('2026-10-15', 60, { state: 'billed' }), entry('2026-10-16', 60, { state: 'draft' }),
  ];
  const rows = toInvoice(entries);
  assert.deepEqual(rows.map((r) => [r.month, r.customerName, r.minutes]), [
    ['2026-10', 'Exempelkund AB', 60], ['2026-10', 'Kund AB', 60],
    ['2026-11', 'Exempelkund AB', 60], ['2026-11', 'Kund AB', 60],
  ]);
});

test('utkast räknas inte som ofakturerat men som ej fakturerat i månadsdiagrammet', () => {
  const entries = [
    entry('2026-11-02', 60), entry('2026-11-03', 120, { state: 'draft' }), entry('2026-11-04', 240, { state: 'billed' }),
  ];
  const c = dashboardCards(entries, [], '2026-11-30');
  assert.equal(c.unbilledMinutes, 60);
  assert.equal(c.unbilledOre, 90_000);
  assert.equal(c.draftMinutes, 120);
  assert.equal(c.monthMinutes, 420);
  assert.deepEqual(toInvoice(entries).map((r) => r.minutes), [60]);
  const nov = monthlyHours(entries, '2026-11-30').find((m) => m.month === '2026-11');
  assert.deepEqual(nov, { month: '2026-11', billedMinutes: 240, notBilledMinutes: 180 });
});

test('obetalt: utfärdad och förfallen räknas, krediterad och kreditfaktura inte', () => {
  const invoices = [
    invoice({ id: 1, total_ore: 125_000 }), // utfärdad
    invoice({ id: 2, total_ore: 250_000, due_date: '2026-11-01' }), // förfallen
    invoice({ id: 3, total_ore: 500_000, is_credited: true, due_date: '2026-11-01' }), // krediterad
    invoice({ id: 4, total_ore: -500_000, is_credit_note: true }), // kreditfaktura, original obetald
    invoice({ id: 5, total_ore: -700_000, is_credit_note: true, original_paid: true }), // att återbetala
    invoice({ id: 6, total_ore: -800_000, is_credit_note: true, original_paid: true, refunded_date: '2026-11-10' }), // återbetald
    invoice({ id: 7, status: 'draft', total_ore: 900_000 }),
    invoice({ id: 8, status: 'paid', paid_date: '2026-11-05', total_ore: 1_000_000 }),
  ];
  const c = dashboardCards([], invoices, '2026-11-30');
  assert.equal(c.unpaidOre, 375_000);
  assert.equal(c.unpaidCount, 2);
  assert.equal(c.overdueCount, 1);
});

test('en förfallen kreditfaktura-original som är krediterad är aldrig obetald', () => {
  const invoices = [invoice({ is_credited: true, due_date: '2020-01-01' })];
  const c = dashboardCards([], invoices, '2026-11-30');
  assert.deepEqual([c.unpaidOre, c.unpaidCount, c.overdueCount], [0, 0, 0]);
});

test('förfallodagen själv är inte förfallen', () => {
  const c = dashboardCards([], [invoice({ due_date: '2026-11-30' })], '2026-11-30');
  assert.equal(c.overdueCount, 0);
  assert.equal(c.unpaidCount, 1);
});

test('betalt i år räknar bara årets betalningar', () => {
  const invoices = [
    invoice({ id: 1, status: 'paid', paid_date: '2026-01-01', total_ore: 100_000 }),
    invoice({ id: 2, status: 'paid', paid_date: '2026-12-31', total_ore: 200_000 }),
    invoice({ id: 3, status: 'paid', paid_date: '2025-12-31', total_ore: 400_000 }),
    invoice({ id: 4, status: 'paid', paid_date: '2027-01-01', total_ore: 800_000 }),
  ];
  assert.equal(dashboardCards([], invoices, '2026-06-15').paidThisYearOre, 300_000);
});

test('betalt i år drar av återbetald kredit samma år', () => {
  const invoices = [
    invoice({ id: 1, status: 'paid', paid_date: '2026-02-01', total_ore: 1_000_000, is_credited: true }),
    invoice({ id: 2, status: 'paid', paid_date: '2026-03-01', total_ore: 500_000 }),
    invoice({ id: 3, total_ore: -1_000_000, is_credit_note: true, original_paid: true, refunded_date: '2026-04-01' }),
    // återbetald ett annat år, och en som ännu inte är återbetald, påverkar inte året
    invoice({ id: 4, total_ore: -300_000, is_credit_note: true, original_paid: true, refunded_date: '2025-12-30' }),
    invoice({ id: 5, total_ore: -200_000, is_credit_note: true, original_paid: true }),
    // en kreditfaktura har inget paid_date som räknas som betalning
    invoice({ id: 6, total_ore: -100_000, is_credit_note: true, paid_date: '2026-05-01' }),
  ];
  assert.equal(dashboardCards([], invoices, '2026-06-15').paidThisYearOre, 500_000);
});

test('countsAsPaidIn är samma urval som Betalt i år', () => {
  const invoices = [
    invoice({ id: 1, status: 'paid', paid_date: '2026-02-01', total_ore: 1_000_000, is_credited: true }),
    invoice({ id: 2, status: 'paid', paid_date: '2025-12-31', total_ore: 400_000 }),
    invoice({ id: 3, total_ore: -1_000_000, is_credit_note: true, original_paid: true, refunded_date: '2026-04-01' }),
    invoice({ id: 4, total_ore: -200_000, is_credit_note: true, original_paid: true }),
    invoice({ id: 5, total_ore: -100_000, is_credit_note: true, paid_date: '2026-05-01' }),
    invoice({ id: 6 }),
  ];
  const rows = invoices.filter((inv) => countsAsPaidIn(inv, '2026'));
  assert.deepEqual(rows.map((r) => r.id), [1, 3]);
  assert.equal(sum(rows, 'total_ore'), dashboardCards([], invoices, '2026-06-15').paidThisYearOre);
});

test('snitt per arbetsdag denna månad', () => {
  const entries = [
    entry('2026-11-02', 300), entry('2026-11-02', 60), // samma dag räknas en gång
    entry('2026-11-03', 240), entry('2026-11-04', 180),
    entry('2026-10-30', 600), // annan månad
  ];
  const c = dashboardCards(entries, [], '2026-11-30');
  assert.equal(c.monthWorkedDays, 3);
  assert.equal(c.monthMinutes, 780);
  assert.equal(c.monthAverageMinutes, 260); // 13 h / 3 dagar = 4,33 h
});

test('snittet avrundas bort från noll vid halva', () => {
  const entries = [entry('2026-11-02', 421), entry('2026-11-03', 420)];
  assert.equal(dashboardCards(entries, [], '2026-11-30').monthAverageMinutes, 421);
});

test('26 veckor med nollor för veckor utan tid, äldst först', () => {
  const entries = [entry('2026-11-30', 60), entry('2026-11-24', 30), entry('2026-06-01', 45), entry('2026-05-31', 999)];
  const weeks = weeklyHours(entries, '2026-12-03');
  assert.equal(weeks.length, 26);
  assert.deepEqual(weeks[25], { week: { year: 2026, week: 49 }, monday: '2026-11-30', month: '2026-12', minutes: 60 });
  assert.deepEqual(weeks[24], { week: { year: 2026, week: 48 }, monday: '2026-11-23', month: '2026-11', minutes: 30 });
  assert.deepEqual(weeks[23].minutes, 0);
  assert.deepEqual(weeks[0], { week: { year: 2026, week: 24 }, monday: '2026-06-08', month: '2026-06', minutes: 0 });
  assert.equal(sum(weeks, 'minutes'), 90); // 2026-06-01 (v23) och tidigare ligger utanför
  assert.equal(weeks.filter((w) => w.minutes === 0).length, 24);
});

test('veckans månad är den som torsdagen ligger i', () => {
  // Veckan 2026-11-30 – 2026-12-06 har torsdag 2026-12-03; veckan 2026-10-26 – 11-01 har torsdag 2026-10-29.
  const weeks = weeklyHours([], '2026-12-03', 6);
  assert.deepEqual(weeks.map((w) => [w.monday, w.month]), [
    ['2026-10-26', '2026-10'], ['2026-11-02', '2026-11'], ['2026-11-09', '2026-11'],
    ['2026-11-16', '2026-11'], ['2026-11-23', '2026-11'], ['2026-11-30', '2026-12'],
  ]);
});

test('veckor över årsskiftet får rätt år och månad, och entries från alla lägen räknas', () => {
  const entries = [entry('2026-12-31', 60, { state: 'billed' }), entry('2027-01-01', 30, { state: 'draft' })];
  const weeks = weeklyHours(entries, '2027-01-04', 3);
  assert.deepEqual(weeks.map((w) => [w.week.year, w.week.week, w.month, w.minutes]), [
    [2026, 52, '2026-12', 0], [2026, 53, '2026-12', 90], [2027, 1, '2027-01', 0],
  ]);
});

test('monthlyHours: januari till innevarande månad, nollor för tomma månader', () => {
  const entries = [
    entry('2026-01-15', 60, { state: 'billed' }), entry('2026-03-02', 30), entry('2026-03-03', 15, { state: 'draft' }),
    entry('2026-04-01', 99), // efter innevarande månad: tas inte med
    entry('2025-12-31', 77),
  ];
  const months = monthlyHours(entries, '2026-03-20');
  assert.deepEqual(months, [
    { month: '2026-01', billedMinutes: 60, notBilledMinutes: 0 },
    { month: '2026-02', billedMinutes: 0, notBilledMinutes: 0 },
    { month: '2026-03', billedMinutes: 0, notBilledMinutes: 45 },
  ]);
});

test('tom indata ger nollor och tomma listor', () => {
  const c = dashboardCards([], [], '2026-12-04');
  assert.deepEqual(c, {
    weekMinutes: 0, prevWeekMinutes: 0, monthMinutes: 0, prevMonthMinutes: 0,
    unbilledMinutes: 0, unbilledOre: 0, draftMinutes: 0,
    unpaidOre: 0, unpaidCount: 0, overdueCount: 0, paidThisYearOre: 0,
    monthAverageMinutes: 0, monthWorkedDays: 0,
  });
  assert.deepEqual(toInvoice([]), []);
  assert.deepEqual(perCustomer([], [], '2026-12-04'), []);
  const weeks = weeklyHours([], '2026-12-04');
  assert.equal(weeks.length, 26);
  assert.ok(weeks.every((w) => w.minutes === 0));
  const months = monthlyHours([], '2026-12-04');
  assert.equal(months.length, 12);
  assert.ok(months.every((m) => m.billedMinutes === 0 && m.notBilledMinutes === 0));
});

test('perCustomer summerar per kund och sorterar på namn', () => {
  const entries = [
    entry('2026-12-01', 60, KUND), entry('2026-05-01', 120, KUND), entry('2025-12-31', 500, KUND),
    entry('2026-12-02', 30, { ...EXEMPEL, rateOre: 120_000, state: 'billed' }),
    entry('2026-12-03', 60, { ...EXEMPEL, rateOre: 120_000, state: 'draft' }),
  ];
  const invoices = [
    invoice({ id: 1, customer_id: 2, customer_name: 'Exempelkund AB', total_ore: 62_500 }),
    invoice({ id: 2, customer_id: 1, total_ore: 25_000, due_date: '2026-01-01' }),
    invoice({ id: 3, customer_id: 1, total_ore: 99_000, status: 'paid', paid_date: '2026-02-01' }),
  ];
  assert.deepEqual(perCustomer(entries, invoices, '2026-12-04'), [
    { customerId: 2, customerName: 'Exempelkund AB', monthMinutes: 90, yearMinutes: 90, unbilledOre: 0, unpaidOre: 62_500 },
    { customerId: 1, customerName: 'Kund AB', monthMinutes: 60, yearMinutes: 180, unbilledOre: 90_000 + 180_000 + 750_000, unpaidOre: 25_000 }, // 60 + 120 + 500 min à 900 kr/h
  ]);
});

test('perCustomer utelämnar kunder med bara nollor', () => {
  const entries = [
    entry('2025-03-01', 600, { ...EXEMPEL, state: 'billed' }), // förra året och fakturerad: inget värde i år
    entry('2026-12-01', 60, { ...KUND, state: 'billed' }),
  ];
  const invoices = [
    invoice({ id: 1, customer_id: 2, customer_name: 'Exempelkund AB', status: 'paid', paid_date: '2026-01-01' }),
    invoice({ id: 2, customer_id: 2, customer_name: 'Exempelkund AB', is_credited: true }),
  ];
  const rows = perCustomer(entries, invoices, '2026-12-04');
  assert.deepEqual(rows.map((r) => r.customerId), [1]);
});

test('perCustomer tar namn från fakturan när kunden saknar tid', () => {
  const rows = perCustomer([], [invoice({ customer_id: 7, customer_name: 'Exempelkund AB' })], '2026-12-04');
  assert.deepEqual(rows, [{ customerId: 7, customerName: 'Exempelkund AB', monthMinutes: 0, yearMinutes: 0, unbilledOre: 0, unpaidOre: 100_000 }]);
});
