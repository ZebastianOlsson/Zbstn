import test from 'node:test';
import assert from 'node:assert/strict';
import { readTable, parseSheetDate } from '../../js/core/sheetTable.js';
import { serialDateToIso } from '../../js/core/format.js';

test('rubriker i annan ordning, med extra mellanslag och versaler, hittas', () => {
  const t = readTable([[' SALDO ', 'x', ' datum'], [100, 'a', '2026-12-01']], ['Datum', 'Saldo']);
  assert.deepEqual(t.missingHeaders, []);
  assert.equal(t.lines[0].cell('Datum'), '2026-12-01');
  assert.equal(t.lines[0].cell('Saldo'), 100);
});

test('saknade rubriker listas i den ordning de begärdes', () => {
  const t = readTable([['Vad']], ['Datum', 'Vad', 'Klar', 'Länk']);
  assert.deepEqual(t.missingHeaders, ['Datum', 'Klar', 'Länk']);
  assert.deepEqual(t.lines, []);
});

test('tom rad hoppas över och radnumren följer arket', () => {
  const t = readTable([['Datum', 'Saldo'], ['2026-01-01', 1], [], ['', '  '], ['2026-01-02', '']], ['Datum', 'Saldo']);
  assert.deepEqual(t.lines.map((l) => l.row), [2, 5]);
  assert.equal(t.lines[1].isEmpty('Saldo'), true);
  assert.equal(t.lines[1].isEmpty('Datum'), false);
});

test('rad med bara tomma kryssrutor (false) hoppas över', () => {
  const t = readTable(
    [['Datum', 'Vad', 'Klar'], ['2026-01-01', 'a', false], ['', '', false], [undefined, undefined, false], ['', 'b', false], ['', '', true]],
    ['Datum'],
  );
  assert.deepEqual(t.lines.map((l) => l.row), [2, 5, 6]);
});

test('parseSheetDate: datumtal, text och ogiltigt', () => {
  assert.equal(parseSheetDate(46357), serialDateToIso(46357));
  assert.equal(parseSheetDate('2026-12-01'), '2026-12-01');
  assert.equal(parseSheetDate('2026-02-30'), null);
  assert.equal(parseSheetDate(undefined), null);
});
