import test from 'node:test';
import assert from 'node:assert/strict';
import {
  billingItems, calendarTasks, fiscalItems, guessCategory, isLate, readTask, repeatDates, sortItems, stripRange, taskItems,
  timelineTodo, TASK_ERRORS,
} from '../../js/core/timeline.js';

const TODAY = '2026-12-03';
const row = (id, due_date, title, extra = {}) => ({ id, due_date, title, category: 'tax', note: '', link: null, done_on: null, auto_key: null, ...extra });
const FISCAL = { start: '2026-11-10', end: '2027-02-28' };

test('taskItems och isLate: försenad är passerad, inte klar och har datum', () => {
  const items = taskItems([row(1, '2026-12-02', 'Igår'), row(2, '2026-12-03', 'Idag'), row(3, null, 'Utan datum'),
    row(4, '2026-11-01', 'Klar', { done_on: '2026-11-01' }), row(5, '2026-11-01', 'Framräknad', { auto_key: 'stamma:2026-12-31' })]);
  assert.deepEqual(items.map((i) => i.taskId), [1, 2, 3, 4]);
  assert.deepEqual(items.filter((i) => isLate(i, TODAY)).map((i) => i.title), ['Igår']);
});

test('sortItems: datumordning, utan datum sist', () => {
  assert.deepEqual(sortItems(taskItems([row(1, null, 'A'), row(2, '2027-01-01', 'C'), row(3, '2027-01-01', 'B'), row(4, '2026-01-01', 'D')])).map((i) => i.title),
    ['D', 'B', 'C', 'A']);
});

test('fiscalItems: fristerna räknas från räkenskapsårets slut och bockas av med auto_key', () => {
  assert.deepEqual(fiscalItems(null, [], TODAY), []);
  const items = fiscalItems(FISCAL, [row(9, '2027-08-31', 'x', { auto_key: 'stamma:2027-02-28', done_on: TODAY })], TODAY);
  assert.deepEqual(items.map((i) => [i.date, i.done, i.milestone, i.taskId]),
    [['2027-02-28', false, true, null], ['2027-08-31', true, false, 9], ['2027-09-30', false, false, null]]);
  const next = fiscalItems(FISCAL, [], '2027-10-01');
  assert.deepEqual(next.filter((i) => isLate(i, '2027-10-01')).map((i) => i.date), ['2027-08-31', '2027-09-30']); // årets slut är aldrig försenat
  assert.deepEqual(next.map((i) => i.date).slice(3), ['2028-02-29', '2028-08-31', '2028-09-30']);
});

test('billingItems: ofakturerad tid, kommande månader, utkast och fakturor', () => {
  assert.deepEqual(billingItems([], [], TODAY), []);
  const entry = (date, state = 'unbilled') => ({ date, minutes: 60, projectId: 1, customerId: 1, customerName: 'Kund AB', rateOre: 100_000, state });
  const inv = (id, status, extra = {}) => ({ id, number: id, customer_name: 'Kund AB', status, is_credit_note: false, is_credited: false,
    original_paid: false, invoice_date: '2026-11-01', due_date: '2026-12-01', period_to: '2026-10-31', ...extra });
  const items = billingItems([entry('2026-11-05'), entry('2026-12-01'), entry('2026-10-05', 'draft')],
    [inv(1, 'paid'), inv(2, 'issued'), inv(3, 'draft', { number: null }), inv(4, 'issued', { is_credited: true }), inv(5, 'issued', { is_credit_note: true })], TODAY);
  const late = items.filter((i) => isLate(i, TODAY)).map((i) => i.title);
  assert.deepEqual(late, ['Fakturera Kund AB för november 2026', 'Kund AB ska betala faktura 2', 'Utfärda utkastet till Kund AB']);
  assert.deepEqual(items.filter((i) => i.done).map((i) => i.title), ['Faktura 1 till Kund AB utfärdad', 'Faktura 2 till Kund AB utfärdad']);
  const coming = items.filter((i) => i.href === null);
  assert.deepEqual([coming.length, coming[0].date, coming.at(-1).date], [12, '2027-01-31', '2027-12-31']);
  // Utan tid den här månaden finns månaden med bland de kommande.
  assert.equal(billingItems([entry('2026-11-05', 'billed')], [], TODAY)[0].date, '2026-12-31');
});

test('timelineTodo: försenat och de närmaste 14 dagarna, inte fakturering eller årets slut', () => {
  const rows = [row(1, '2026-12-17', 'Nära', { link: 'https://example.com' }), row(2, '2026-12-18', 'Senare'), row(3, '2026-11-01', 'Sen'), row(4, null, 'Utan')];
  assert.deepEqual(timelineTodo(rows, { start: '2026-01-10', end: '2026-12-31' }, TODAY), [
    { date: '2026-11-01', what: 'Sen', link: null, daysLeft: -32 }, { date: '2026-12-17', what: 'Nära', link: 'https://example.com', daysLeft: 14 }]);
});

test('stripRange och repeatDates', () => {
  assert.deepEqual(stripRange('2027-01-31'), { from: '2026-12-01', to: '2028-01-31' });
  assert.deepEqual(repeatDates('2027-01-31', true).slice(0, 3), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(repeatDates('2027-01-31', true).length, 12);
  assert.deepEqual(repeatDates(null, false), [null]);
});

test('readTask', () => {
  const read = (extra) => readTask({ title: ' Påhittat ', date: '', category: 'tax', note: ' x ', link: '', ...extra });
  assert.deepEqual(read({}), { task: { title: 'Påhittat', due_date: null, category: 'tax', note: 'x', link: null } });
  assert.equal(read({ title: ' ' }).error, TASK_ERRORS.title);
  assert.equal(read({ date: '2026-02-30' }).error, TASK_ERRORS.date);
  assert.equal(read({ monthly: true }).error, TASK_ERRORS.repeat);
  assert.equal(read({ link: 'javascript:alert(1)' }).error, TASK_ERRORS.link);
});

test('calendarTasks: rader som redan finns hoppas över, klara rader blir klara', () => {
  assert.deepEqual(['Preliminärskatt mars', 'Årsredovisning till Bolagsverket', 'Årsstämma', 'Fakturera Kund AB', 'Deklarera moms', 'Annat'].map(guessCategory),
    ['tax', 'company', 'company', 'billing', 'tax', 'company']);
  const cal = (date, what, done = false) => ({ row: 2, date, what, done, link: null, note: '' });
  assert.deepEqual(calendarTasks([cal('2026-12-10', 'Moms'), cal('2026-12-11', 'Moms', true)], [row(1, '2026-12-10', 'Moms')]),
    [{ title: 'Moms', due_date: '2026-12-11', category: 'tax', note: '', link: null, done_on: '2026-12-11' }]);
});
