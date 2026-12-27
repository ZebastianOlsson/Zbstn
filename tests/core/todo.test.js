import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseTodo, calendarTodo, assignmentTodo } from '../../js/core/todo.js';

const TODAY = '2026-12-03';

test('databaseTodo: bara förfallna fakturor och avslutade månader', () => {
  const inv = (due_date, total_ore, extra = {}) => ({ status: 'issued', due_date, total_ore, ...extra });
  const entry = (date, state = 'unbilled') => ({ date, minutes: 60, projectId: 1, customerId: 1, customerName: 'Kund AB', rateOre: 100_000, state });
  const todo = databaseTodo({
    today: TODAY,
    invoices: [inv('2026-12-02', 1000), inv('2026-12-03', 2000), inv('2026-11-01', 4000, { status: 'paid' }), inv('2026-11-01', 500)],
    entries: [entry('2026-12-01'), entry('2026-11-05'), entry('2026-10-05'), entry('2026-10-06', 'draft')],
  });
  assert.deepEqual(todo.overdue, { count: 2, ore: 1500 });
  assert.deepEqual(todo.billing.map((r) => [r.month, r.amountOre]), [['2026-10', 100_000], ['2026-11', 100_000]]);
});

test('calendarTodo: passerade datum och de närmaste 14 dagarna, inte klara', () => {
  const row = (date, done = false) => ({ row: 2, date, what: 'Påhittat', done, link: null, note: '' });
  const dates = calendarTodo([row('2026-12-17'), row('2026-12-18'), row('2026-11-01'), row('2026-12-04', true)], TODAY).map((r) => r.date);
  assert.deepEqual(dates, ['2026-11-01', '2026-12-17']);
});

test('assignmentTodo: bara uppdrag inom påminnelsetiden', () => {
  const row = (customer, end) => ({ row: 2, customer, what: '', start: null, end, remindDays: 60, link: null, note: '' });
  assert.deepEqual(assignmentTodo([row('Kund AB', '2027-01-10'), row('Exempel AB', '2027-06-30'), row('Annan AB', null)], [], TODAY)
    .map((i) => i.customer), ['Kund AB']);
});
