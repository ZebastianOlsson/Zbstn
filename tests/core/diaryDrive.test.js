import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSheetValues } from '../../js/core/sheetPaste.js';
import { compareDiary } from '../../js/core/diaryDrive.js';

const HEADER = ['Datum', 'Kund', 'Timmar'];
const parse = (...rows) => parseSheetValues([HEADER, ...rows]);
const daysOf = (result) => result.sections.flatMap((s) => s.days);
const app = (date, customerName, minutes) => ({ date, customerName, minutes });

test('ny dag hamnar i parsed', () => {
  const parsed = parse(['2026-11-03', 'Exempelkunden AB', 4]);
  const result = compareDiary(parsed, []);
  assert.equal(result.newCount, 1);
  assert.equal(result.existingCount, 0);
  assert.equal(daysOf(result.parsed).length, 1);
  assert.equal(result.parsed.sheet, true);
  assert.equal(result.parsed.missingStatus, parsed.missingStatus);
});

test('befintlig dag räknas och tas bort, namn jämförs utan skiftläge och blanksteg', () => {
  const parsed = parse(['2026-11-03', ' exempelkunden ab ', 4]);
  const result = compareDiary(parsed, [app('2026-11-03', 'Exempelkunden AB', 240)]);
  assert.equal(result.existingCount, 1);
  assert.equal(result.newCount, 0);
  assert.deepEqual(result.parsed.sections, []);
  assert.deepEqual(result.differs, []);
});

test('summerar arkets tid per nyckel och jämför med appen', () => {
  const same = compareDiary(parse(['2026-11-03', 'Kund B', 4], ['2026-11-03', 'Kund B', 4]),
    [app('2026-11-03', 'Kund B', 480)]);
  assert.deepEqual(same.differs, []);
  assert.equal(same.existingCount, 2);
  const diff = compareDiary(parse(['2026-11-03', 'Kund B', 4], ['2026-11-03', 'Kund B', 4]),
    [app('2026-11-03', 'Kund B', 420)]);
  assert.deepEqual(diff.differs, [{ date: '2026-11-03', customerName: 'Kund B', appMinutes: 420, sheetMinutes: 480 }]);
});

test('appens tid i flera projekt läggs ihop och appens namnstavning används', () => {
  const result = compareDiary(parse(['2026-11-03', 'kund b', 4]),
    [app('2026-11-03', 'Kund B', 120), app('2026-11-03', 'KUND B', 60)]);
  assert.deepEqual(result.differs, [{ date: '2026-11-03', customerName: 'Kund B', appMinutes: 180, sheetMinutes: 240 }]);
});

test('ogiltiga timmar på en befintlig dag ger sheetMinutes null, en gång per nyckel', () => {
  const result = compareDiary(parse(['2026-11-03', 'Kund B', 'x'], ['2026-11-03', 'Kund B', 4]),
    [app('2026-11-03', 'Kund B', 240)]);
  assert.deepEqual(result.differs, [{ date: '2026-11-03', customerName: 'Kund B', appMinutes: 240, sheetMinutes: null }]);
});

test('rad utan giltigt datum, okänd kund och tom kund är alltid nya', () => {
  const parsed = parse(['inte ett datum', 'Kund B', 4], ['2026-11-03', 'Okänd AB', 4], ['2026-11-03', '', 4]);
  const result = compareDiary(parsed, [app('2026-11-03', 'Kund B', 240)]);
  assert.equal(result.newCount, 3);
  assert.equal(result.existingCount, 0);
  assert.deepEqual(result.differs, []);
});

test('sektion där alla dagar finns tas bort, andra behålls, indata muteras inte', () => {
  const parsed = parse(['2026-11-03', 'Kund B', 4], ['2026-11-04', 'Kund B', 4], ['2026-11-03', 'Kund C', 4]);
  const before = JSON.stringify(parsed);
  const result = compareDiary(parsed, [app('2026-11-03', 'Kund B', 240), app('2026-11-04', 'Kund B', 240)]);
  assert.equal(JSON.stringify(parsed), before);
  assert.equal(result.parsed.sections.length, 1);
  assert.equal(daysOf(result.parsed)[0].date, '2026-11-03');
  assert.equal(result.existingCount, 2);
  assert.equal(result.newCount, 1);
});

test('differs sorteras på datum och sedan kundnamn', () => {
  const parsed = parse(['2026-11-04', 'Kund A', 1], ['2026-11-03', 'Kund C', 1], ['2026-11-03', 'Kund B', 1]);
  const result = compareDiary(parsed, [app('2026-11-04', 'Kund A', 60 * 2), app('2026-11-03', 'Kund C', 120),
    app('2026-11-03', 'Kund B', 120)]);
  assert.deepEqual(result.differs.map((d) => `${d.date} ${d.customerName}`),
    ['2026-11-03 Kund B', '2026-11-03 Kund C', '2026-11-04 Kund A']);
});
