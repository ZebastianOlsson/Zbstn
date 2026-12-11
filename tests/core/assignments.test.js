import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSIGNMENT_HEADERS, DEFAULT_REMIND_DAYS, parseAssignmentsSheet, assignmentOverview } from '../../js/core/assignments.js';
import { serialDateToIso } from '../../js/core/format.js';

const TODAY = '2026-12-11';
const HEAD = ['Kund', 'Uppdrag', 'Start', 'Slut', 'Påminn dagar innan', 'Avtal', 'Anteckning'];
const sheet = (...rows) => [HEAD, ...rows];
const BASE = sheet(
  ['  kund ab ', 'Utveckling', '2026-09-01', '2027-01-31', '', 'https://example.com/avtal'],
  ['Exempel AB', 'Rådgivning', '', '', '', 'javascript:alert(1)'],
  ['Nytt Bolag AB', '', '2027-02-01', '2027-06-30', '', ''],
  ['Gammal AB', '', '', '2026-11-30', '', ''],
  ['Långt AB', '', '', '2027-06-30', 30, ''],
);
const ENTRIES = [
  { customerName: 'Kund AB', date: '2026-08-31', minutes: 480 },
  { customerName: 'Kund AB', date: '2026-09-01', minutes: 480 },
  { customerName: 'Kund AB', date: '2026-12-10', minutes: 240 },
  { customerName: 'Kund AB', date: '2026-12-12', minutes: 480 },
  { customerName: 'Exempel AB', date: '2025-05-01', minutes: 120 },
];
const one = (cells) => parseAssignmentsSheet(sheet(cells));

test('konstanter och saknade rubriker', () => {
  assert.deepEqual(ASSIGNMENT_HEADERS, ['Kund', 'Slut']);
  assert.equal(DEFAULT_REMIND_DAYS, 60);
  assert.deepEqual(parseAssignmentsSheet([['Kund']]).missingHeaders, ['Slut']);
});

test('raderna tolkas', () => {
  const out = parseAssignmentsSheet(BASE);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.rows.map((r) => r.row), [2, 3, 4, 5, 6]);
  const [a, b, , , e] = out.rows;
  assert.equal(a.customer, 'kund ab');
  assert.equal(a.what, 'Utveckling');
  assert.equal(a.start, '2026-09-01');
  assert.equal(a.end, '2027-01-31');
  assert.equal(a.remindDays, 60);
  assert.equal(a.link, 'https://example.com/avtal');
  assert.equal(a.note, '');
  assert.equal(b.end, null);
  assert.equal(b.start, null);
  assert.equal(b.link, null);
  assert.equal(e.remindDays, 30);
});

test('datumtal och text ger samma datum', () => {
  const iso = serialDateToIso(46418);
  assert.equal(one(['Kund AB', '', 46418, 46418]).rows[0].start, iso);
  assert.equal(one(['Kund AB', '', '', 46418]).rows[0].end, iso);
  assert.equal(one(['Kund AB', '', '', iso]).rows[0].end, iso);
});

test('Påminn dagar innan: tal eller siffror', () => {
  const r = (v) => one(['Kund AB', '', '', '', v]);
  for (const [v, want] of [[0, 0], ['0', 0], [' 14 ', 14], [365, 365], ['', 60], [undefined, 60], ['  ', 60]]) {
    assert.equal(r(v).rows[0].remindDays, want, String(v));
  }
});

test('fel gör att raden inte används', () => {
  const MSG = 'Påminn dagar innan ska vara ett heltal från 0 till 365.';
  const cases = [
    [['', '', '', '2027-01-01'], 'Kund saknas.'],
    [['A', '', '', 'snart'], 'Slut är inte ett datum.'],
    [['A', '', 'x', ''], 'Start är inte ett datum.'],
    [['A', '', '2027-02-01', '2027-01-01'], 'Start ligger efter Slut.'],
    [['A', '', '', '', '-1'], MSG],
    [['A', '', '', '', 366], MSG],
    [['A', '', '', '', '2,5'], MSG],
    [['A', '', '', '', 2.5], MSG],
    [['A', '', '', '', true], MSG],
  ];
  const out = parseAssignmentsSheet(sheet(...cases.map(([c]) => c)));
  assert.deepEqual(out.rows, []);
  assert.deepEqual(out.problems, cases.map(([, message], i) => ({ row: i + 2, message })));
});

test('översikt: status, dagar kvar, timmar och ordning', () => {
  const { rows } = parseAssignmentsSheet(BASE);
  const out = assignmentOverview(rows, ENTRIES, TODAY);
  assert.deepEqual(out.items.map((i) => i.customer), ['kund ab', 'Långt AB', 'Exempel AB', 'Nytt Bolag AB']);
  assert.equal(out.endedCount, 1);
  const [k, l, e, n] = out.items;
  assert.deepEqual([k.status, k.daysLeft, k.minutes, k.hasCustomer], ['ending', 51, 720, true]);
  assert.deepEqual([l.status, l.daysLeft, l.hasCustomer], ['active', 201, false]);
  assert.deepEqual([e.status, e.daysLeft, e.minutes, e.hasCustomer], ['active', null, 120, true]);
  assert.equal(n.status, 'upcoming');
});

test('Slut idag är ending med 0 dagar kvar och inte avslutat', () => {
  const { rows } = one(['Kund AB', '', '', TODAY]);
  const out = assignmentOverview(rows, [], TODAY);
  assert.equal(out.endedCount, 0);
  assert.deepEqual([out.items[0].status, out.items[0].daysLeft], ['ending', 0]);
});

test('Påminnelse 0 ger active när slutet ligger framåt', () => {
  const { rows } = one(['Kund AB', '', '', '2026-12-16', 0]);
  assert.equal(assignmentOverview(rows, [], TODAY).items[0].status, 'active');
});

test('två ending sorteras på slut, lika slut behåller radordningen', () => {
  const { rows } = parseAssignmentsSheet(sheet(
    ['B', '', '', '2027-01-20'], ['C', '', '', '2027-01-10'], ['A', '', '', '2027-01-10'],
  ));
  const out = assignmentOverview(rows, [], TODAY);
  assert.deepEqual(out.items.map((i) => i.customer), ['C', 'A', 'B']);
});

test('ett årtal i Start eller Slut är inte ett datum, ett riktigt serienummer går bra', () => {
  const slut = one(['Kund AB', '', '', 2027]);
  assert.deepEqual(slut.rows, []);
  assert.deepEqual(slut.problems, [{ row: 2, message: 'Slut är inte ett datum.' }]);
  const start = one(['Kund AB', '', 2027, '']);
  assert.deepEqual(start.rows, []);
  assert.deepEqual(start.problems, [{ row: 2, message: 'Start är inte ett datum.' }]);
  const serial = 46_400; // 2027-02-xx
  const ok = one(['Kund AB', '', '', serial]);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.rows[0].end, serialDateToIso(serial));
  assert.ok(ok.rows[0].end.startsWith('2027-'));
});

test('kundnamn med hårt mellanslag eller flera mellanslag matchar tidposterna', () => {
  const { rows } = one(['Kund AB', '', '', '']);
  const entries = [
    { customerName: 'Kund AB', date: '2026-12-01', minutes: 60 },
    { customerName: 'kund   ab', date: '2026-12-02', minutes: 30 },
  ];
  const item = assignmentOverview(rows, entries, TODAY).items[0];
  assert.equal(item.minutes, 90);
  assert.equal(item.hasCustomer, true);
});
