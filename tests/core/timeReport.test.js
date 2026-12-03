import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, fetchRange, groupMonth, summaryText } from '../../js/core/timeReport.js';

let nextId = 0;
const row = (date, minutes) => ({
  id: ++nextId, date, minutes, notes: '', projectId: 1, projectName: 'Löpande',
  customerId: 1, customerName: 'Kund AB', invoiceId: null, invoiceStatus: null, invoiceNumber: null,
});

test('summarize räknar distinkta dagar och snitt', () => {
  const rows = [row('2026-11-24', 240), row('2026-11-24', 180), row('2026-11-25', 420)];
  assert.deepEqual(summarize(rows), { totalMinutes: 840, workedDays: 2, averageMinutes: 420 });
});
test('summarize av inget är noll', () =>
  assert.deepEqual(summarize([]), { totalMinutes: 0, workedDays: 0, averageMinutes: 0 }));
test('snittet avrundas till hel minut', () =>
  assert.equal(summarize([row('2026-11-02', 420), row('2026-11-03', 420), row('2026-11-04', 480)]).averageMinutes, 440));
test('snittet avrundas bort från noll vid halva', () =>
  assert.equal(summarize([row('2026-11-02', 421), row('2026-11-03', 420)]).averageMinutes, 421));

test('fetchRange går från måndag i första veckan till söndag i sista', () =>
  assert.deepEqual(fetchRange(2026, 12), { from: '2026-11-30', to: '2027-01-03' }));
test('fetchRange för månad i linje med veckor är exakt', () =>
  assert.deepEqual(fetchRange(2026, 6), { from: '2026-06-01', to: '2026-07-05' }));

test('groupMonth sorterar vecka och dag nyast först och släpper andra månader', () => {
  const rows = [row('2026-11-30', 60), row('2026-12-01', 120), row('2026-12-03', 450), row('2026-12-08', 480)];
  const weeks = groupMonth(rows, 2026, 12);
  assert.deepEqual(weeks.map((w) => w.week.week), [50, 49]);
  assert.equal(weeks[0].monthMinutes, 480);
  assert.equal(weeks[1].monthMinutes, 570);
  assert.deepEqual(weeks[1].days.map((d) => d.date), ['2026-12-03', '2026-12-01']);
});

test('vecka inuti månaden har ingen helveckosumma', () =>
  assert.equal(groupMonth([row('2026-12-09', 60)], 2026, 12)[0].fullWeekMinutes, null));

test('vecka över månadsskifte får helveckosumma från hela intervallet', () => {
  const rows = [row('2026-11-30', 300), row('2026-12-01', 120), row('2026-12-03', 450)];
  const [week] = groupMonth(rows, 2026, 12);
  assert.equal(week.monthMinutes, 570);
  assert.equal(week.fullWeekMinutes, 870);
});

test('hela veckan visas bara vid månadsskifte med tid i grannmånaden', () => {
  const rows = [row('2026-11-30', 480), row('2026-12-01', 420)];   // v. 49 går över månadsskiftet
  const [w] = groupMonth(rows, 2026, 12);
  assert.equal(w.monthMinutes, 420); assert.equal(w.fullWeekMinutes, 900);
});

test('korsande vecka med all tid i månaden saknar helveckosumma', () => {
  const rows = [row('2026-12-01', 120), row('2026-12-03', 450)];
  const [week] = groupMonth(rows, 2026, 12);
  assert.equal(week.monthMinutes, 570);
  assert.equal(week.fullWeekMinutes, null);
});

test('vecka över årsskifte räknas som korsande', () => {
  const [week] = groupMonth([row('2026-12-31', 60), row('2027-01-02', 60)], 2026, 12);
  assert.equal(week.monthMinutes, 60);
  assert.equal(week.fullWeekMinutes, 120);
});

test('flera poster samma dag summeras, högst id först', () => {
  const a = row('2026-12-03', 240);
  const b = row('2026-12-03', 60);
  const [day] = groupMonth([a, b], 2026, 12)[0].days;
  assert.equal(day.minutes, 300);
  assert.deepEqual(day.entries.map((e) => e.id), [b.id, a.id]);
});

for (const [total, days, avg, expected] of [
  [8880, 21, 420, '148 h · 21 dagar · snitt 7 h/dag'],
  [450, 1, 450, '7,5 h · 1 dag · snitt 7,5 h/dag'],
  [0, 0, 0, '0 h · 0 dagar · snitt 0 h/dag'],
]) {
  test(`summaryText ${expected}`, () =>
    assert.equal(summaryText({ totalMinutes: total, workedDays: days, averageMinutes: avg }), expected));
}
