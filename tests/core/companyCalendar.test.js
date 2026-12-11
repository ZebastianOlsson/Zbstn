import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_HEADERS, parseCalendarSheet, upcoming, daysText } from '../../js/core/companyCalendar.js';

const TODAY = '2026-12-11';
const HEAD = ['Datum', 'Vad', 'Klar', 'Länk', 'Anteckning'];
const sheet = (...rows) => [HEAD, ...rows];

test('rubriker och saknade rubriker', () => {
  assert.deepEqual(CALENDAR_HEADERS, ['Datum', 'Vad']);
  assert.deepEqual(parseCalendarSheet([['Datum']]).missingHeaders, ['Vad']);
});

test('Klar tolkas', () => {
  for (const v of [true, 'x', 'ja', 'TRUE', 46357, 1]) {
    assert.equal(parseCalendarSheet(sheet(['2026-12-20', 'A', v])).rows[0].done, true, String(v));
  }
  for (const v of [false, 'FALSE', 'nej', ' Nej ', '', undefined, 0]) {
    assert.equal(parseCalendarSheet(sheet(['2026-12-20', 'A', v])).rows[0].done, false, String(v));
  }
  assert.equal(parseCalendarSheet([['Datum', 'Vad'], ['2026-12-20', 'A']]).rows[0].done, false);
});

test('Länk bara https', () => {
  const link = (v) => parseCalendarSheet(sheet(['2026-12-20', 'A', '', v])).rows[0].link;
  assert.equal(link('https://www.skatteverket.se/'), 'https://www.skatteverket.se/');
  for (const v of ['http://exempel.se', 'javascript:alert(1)', '  ', undefined]) assert.equal(link(v), null);
});

test('datumtal och text ger samma datum, anteckning och radnummer', () => {
  const r = parseCalendarSheet(sheet([46367, 'A', '', '', 'N'], ['2026-12-11', 'B'])).rows;
  assert.equal(r[0].date, r[1].date);
  assert.equal(r[0].note, 'N');
  assert.equal(r[1].note, '');
  assert.deepEqual(r.map((x) => x.row), [2, 3]);
});

test('fel: ogiltigt datum och tomt Vad', () => {
  const out = parseCalendarSheet(sheet(['kvack', 'A'], ['2026-12-20', ''], ['', '']));
  assert.deepEqual(out.rows, []);
  assert.deepEqual(out.problems, [
    { row: 2, message: 'Datum saknas eller är ogiltigt.' },
    { row: 3, message: 'Vad saknas.' },
  ]);
});

const mk = (date, row, done = false) => ({ row, date, what: 'X', done, link: null, note: '' });

test('upcoming delar upp rader', () => {
  const rows = [mk('2026-12-01', 2), mk('2026-12-11', 3), mk('2026-12-25', 4), mk('2027-02-09', 5), mk('2027-02-10', 6), mk('2026-12-12', 7, true)];
  const u = upcoming(rows, TODAY);
  assert.deepEqual(u.overdue.map((r) => r.date), ['2026-12-01']);
  assert.equal(u.overdue[0].daysLeft, -10);
  assert.deepEqual(u.soon.map((r) => r.date), ['2026-12-11', '2026-12-25', '2027-02-09']);
  assert.deepEqual(u.soon.map((r) => r.daysLeft), [0, 14, 60]);
  assert.equal(u.laterCount, 1);
});

test('upcoming: lika datum behåller arkets ordning, sorterat på datum', () => {
  const u = upcoming([mk('2026-12-20', 5), mk('2026-12-15', 9), mk('2026-12-20', 3)], TODAY);
  assert.deepEqual(u.soon.map((r) => r.row), [9, 3, 5]);
});

test('daysText', () => {
  assert.equal(daysText(0), 'idag');
  assert.equal(daysText(1), 'imorgon');
  assert.equal(daysText(5), 'om 5 dagar');
  assert.equal(daysText(-1), 'igår');
  assert.equal(daysText(-4), '4 dagar sedan');
});

test('rad med bara Klar ifyllt hoppas över', () => {
  const r = parseCalendarSheet([CALENDAR_HEADERS.concat(['Klar']), ['', '', 'FALSE'], ['', '', true], ['', 'Något', false]]);
  assert.deepEqual(r.problems.map((p) => p.row), [4]);
  assert.deepEqual(r.rows, []);
});
