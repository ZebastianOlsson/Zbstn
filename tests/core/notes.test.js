import test from 'node:test';
import assert from 'node:assert/strict';
import {
  measureIndent, createIndentTracker, parseNotes, serializeNotes, normalizeNotes, notesSummary, mergeNotes,
} from '../../js/core/notes.js';

const levels = (...widths) => {
  const t = createIndentTracker();
  return widths.map((w) => t.next(w));
};

test('första raden är nivå 0 oavsett bredd', () => assert.deepEqual(levels(6, 8), [0, 1]));
test('djupare skjuts på och utdrag poppar', () => assert.deepEqual(levels(0, 4, 8, 4, 0), [0, 1, 2, 1, 0]));
test('samma bredd behåller nivån', () => assert.deepEqual(levels(0, 2, 2, 0), [0, 1, 1, 0]));
test('nivån kapas vid 3', () => assert.deepEqual(levels(0, 2, 4, 6, 8, 8), [0, 1, 2, 3, 3, 3]));
test('utdrag till aldrig använd bredd poppar tills toppen inte är mindre', () =>
  assert.deepEqual(levels(0, 4, 8, 2), [0, 1, 2, 0]));
test('utdrag mellan använda bredder landar på omslutande nivå', () =>
  assert.deepEqual(levels(0, 4, 8, 6), [0, 1, 2, 1]));
test('bredd mindre än första blir ny bas', () => assert.deepEqual(levels(4, 8, 2, 2, 4), [0, 1, 0, 0, 1]));

test('measureIndent räknar tab som 4', () => {
  assert.equal(measureIndent('abc'), 0);
  assert.equal(measureIndent('   - x'), 3);
  assert.equal(measureIndent('\t\tx'), 8);
  assert.equal(measureIndent('\t  x'), 6);
  assert.equal(measureIndent('  '), 2);
});

test('vanliga rader blir punkter', () =>
  assert.equal(normalizeNotes('flytta data\r\ngranska rapporten\n\n'), '- flytta data\n- granska rapporten'));
test('underpunkter bevaras från blanksteg och tabbar', () =>
  assert.equal(normalizeNotes('- a\n    - b\n\t\t- c\n- d'), '- a\n  - b\n    - c\n- d'));
test('punkttecken och släpande blanksteg tas bort', () =>
  assert.equal(normalizeNotes('• x  \n* y\n-   z'), '- x\n- y\n- z'));
test('text med timmar inuti behålls', () =>
  assert.equal(normalizeNotes('- möte om planeringen (2h)'), '- möte om planeringen (2h)'));
test('tom och icke-sträng blir tom', () => {
  assert.equal(normalizeNotes('  \n '), '');
  assert.equal(normalizeNotes(null), '');
  assert.equal(normalizeNotes(undefined), '');
});
test('enbart punkttecken på en rad hoppas över', () => assert.equal(normalizeNotes('-\n• \na'), '- a'));

test('parse av serialiserat ger samma text', () => {
  const s = '- a\n  - b\n    - c\n      - d\n- e\n  - f';
  assert.equal(serializeNotes(parseNotes(s)), s);
  assert.equal(normalizeNotes(s), s);
});
test('parseNotes ger nivåer och text', () =>
  assert.deepEqual(parseNotes('a\n  b\n  c'), [
    { level: 0, text: 'a' }, { level: 1, text: 'b' }, { level: 1, text: 'c' },
  ]));
test('parseNotes kapar nivån vid 3', () =>
  assert.deepEqual(parseNotes('a\n  b\n    c\n      d\n        e').map((i) => i.level), [0, 1, 2, 3, 3]));
test('punkttecken utan blanksteg efter är text', () =>
  assert.equal(normalizeNotes('-5 grader\n*fet*'), '- -5 grader\n- *fet*'));

test('notesSummary fogar nivå 0', () => assert.equal(notesSummary('- a\n  - b\n- d', 80), 'a · d'));
test('notesSummary kortar med ellips inom maxChars', () => {
  const s = notesSummary('- abcdef\n- ghij', 8);
  assert.equal(s, 'abcdef…');
  assert.ok(s.length <= 8);
  assert.equal(notesSummary('- abcdef\n- ghij', 13), 'abcdef · ghij');
});
test('notesSummary av tom är tom', () => assert.equal(notesSummary('', 10), ''));

test('mergeNotes', () => {
  assert.equal(mergeNotes('- a', '- b'), '- a\n- b'); assert.equal(mergeNotes('', 'b'), '- b');
});
test('mergeNotes med tom ena sidan ger den andra normaliserad', () => {
  assert.equal(mergeNotes('a', ''), '- a');
  assert.equal(mergeNotes('', ''), '');
});
