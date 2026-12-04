import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG, parseDiary, withDateText, withHoursText } from '../../js/core/diary.js';

const FIXTURE = [
  'Kund AB Dagbok Oktober (Fakturerad)',
  '2026-10-01',
  '4h',
  '- planerade veckan',
  '',
  '2026-10-02',
  '6h',
  '- skrev testfall',
  '    - underpunkt ett',
  '',
  '2026-10-05',
  '8h',
  '- fortsatt arbete',
  '',
  'Kund AB Dagbok November (Ej Fakturerad)',
  '2026-11-09',
  '4h',
  '- genomgång av krav',
  '',
  '2020-11-10',
  '5h',
  '- granskning',
  '',
  '2026-11-11',
  '6h',
  'text utan punkttecken',
  '',
  '2026-11-12 7h',
  '- rättade fel',
  '',
  '2026-11-26',
  '7h',
  '- uppföljning',
  '    - underpunkt',
  '- möte om planen (2h)',
].join('\n');

const parse = (t) => parseDiary(t).sections;
const oneDay = (t) => parse(t)[0].days[0];
const dayOn = (date) => parse(FIXTURE).flatMap((s) => s.days).find((d) => d.dateText === date);

test('två sektioner med dagar', () => {
  const s = parse(FIXTURE);
  assert.equal(s.length, 2);
  assert.deepEqual([s[0].customerName, s[0].month, s[0].status], ['Kund AB', 10, 'invoiced']);
  assert.deepEqual([s[1].customerName, s[1].month, s[1].status], ['Kund AB', 11, 'not_invoiced']);
  assert.deepEqual(s[0].days.map((d) => d.minutes), [240, 360, 480]);
  assert.equal(s[1].days.length, 5);
});

test('tid i punkttext räknas inte som timmar', () => {
  const d = parseDiary('Kund AB Dagbok November\n2026-11-25\n7h\n- möte med beställaren (2h)').sections[0].days[0];
  assert.equal(d.minutes, 420); assert.deepEqual(d.notes, [{ level: 0, text: 'möte med beställaren (2h)' }]);
});

test('fixturens dag med underpunkt och (2h)', () => {
  const d = dayOn('2026-11-26');
  assert.equal(d.minutes, 420);
  assert.deepEqual(d.notes, [
    { level: 0, text: 'uppföljning' },
    { level: 1, text: 'underpunkt' },
    { level: 0, text: 'möte om planen (2h)' },
  ]);
});

test('datum med fel år tolkas ändå', () => {
  assert.equal(parse(FIXTURE)[1].days[1].date, '2020-11-10');
});

test('fixturens rad utan punkttecken och timmar på datumraden', () => {
  const noMarker = dayOn('2026-11-11');
  assert.deepEqual(noMarker.notes, [{ level: 0, text: 'text utan punkttecken' }]);
  assert.deepEqual(noMarker.parseFlags, [FLAG.NO_BULLET_MARKER]);
  const onLine = dayOn('2026-11-12');
  assert.equal(onLine.minutes, 420);
  assert.deepEqual(onLine.parseFlags, [FLAG.HOURS_ON_DATE_LINE]);
});

test('radnummer är 1-baserade', () => {
  const s = parse(FIXTURE);
  assert.equal(s[0].lineNumber, 1);
  assert.equal(s[0].days[0].lineNumber, 2);
  assert.equal(s[1].lineNumber, 15);
});

test('CRLF och tabbar ger samma resultat som LF', () => {
  assert.deepEqual(parseDiary(FIXTURE.replaceAll('\n', '\r\n').replaceAll('    - ', '\t- ')), parseDiary(FIXTURE));
});

test('ensamt CR delar rader', () => {
  const d = oneDay('2026-11-02\r4h\r- x');
  assert.equal(d.minutes, 240);
  assert.deepEqual(d.notes, [{ level: 0, text: 'x' }]);
});

test('BOM tas bort', () => {
  assert.equal(parse('﻿Kund AB Dagbok Oktober')[0].customerName, 'Kund AB');
});

test('4h30 är ogiltigt, inte 4', () => {
  const d = oneDay('2026-11-02\n4h30\n- x');
  assert.equal(d.minutes, null);
  assert.ok(d.parseFlags.includes(FLAG.INVALID_HOURS));
});

test('saknade timmar flaggas och punkten behålls', () => {
  const d = oneDay('2026-11-02\n- x');
  assert.ok(d.parseFlags.includes(FLAG.MISSING_HOURS));
  assert.deepEqual(d.notes, [{ level: 0, text: 'x' }]);
});

test('datum utan något efter är saknade timmar', () => {
  assert.ok(oneDay('2026-11-02').parseFlags.includes(FLAG.MISSING_HOURS));
});

test('ogiltigt datum flaggas', () => {
  const d = oneDay('2026-02-30\n4h');
  assert.equal(d.date, null);
  assert.ok(d.parseFlags.includes(FLAG.INVALID_DATE));
});

test('dagar före rubrik får sektion utan rubrik', () => {
  const s = parse('2026-11-02\n4h\n- x');
  assert.equal(s.length, 1);
  assert.equal(s[0].customerName, null);
  assert.equal(s[0].month, null);
  assert.equal(s[0].status, 'none');
});

test('fortsättningsrad läggs på föregående punkt', () => {
  const d = oneDay('2026-11-02\n4h\n- a\nfortsättning');
  assert.deepEqual(d.notes, [{ level: 0, text: 'a fortsättning' }]);
  assert.ok(d.parseFlags.includes(FLAG.CONTINUATION_LINE));
});

test('rad utan markör och utan föregående punkt blir nivå-0-punkt', () => {
  const d = oneDay('2026-11-02\n4h\nfri text');
  assert.deepEqual(d.notes, [{ level: 0, text: 'fri text' }]);
  assert.ok(d.parseFlags.includes(FLAG.NO_BULLET_MARKER));
});

test('rubrikens status', () => {
  const cases = [['(Fakturerad)', 'invoiced'], ['(ej fakturerad)', 'not_invoiced'], ['(klar)', 'other'], ['', 'none']];
  for (const [suffix, expected] of cases) {
    assert.equal(parse(`Kund AB Dagbok Oktober ${suffix}`)[0].status, expected, suffix);
  }
});

test('tom kund blir null', () => {
  assert.equal(parse('Dagbok Oktober')[0].customerName, null);
});

test('okänd månad rapporteras', () => {
  const s = parse('Kund AB Dagbok Movember')[0];
  assert.equal(s.month, null);
  assert.ok(s.lineIssues.some((i) => i.flag === FLAG.UNKNOWN_MONTH));
});

test('okänd rad mellan rubrik och första datum', () => {
  const s = parse('Kund AB Dagbok Oktober\nnågot konstigt\n2026-10-01\n4h')[0];
  assert.deepEqual(s.lineIssues, [{ lineNumber: 2, flag: FLAG.UNRECOGNIZED_LINE, text: 'något konstigt' }]);
});

test('text med Dagbok inne i en dag är fortsättning, inte rubrik', () => {
  const s = parse('Kund AB Dagbok Oktober\n2026-10-01\n4h\n- a\nskrev om Dagbok funktion');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].days[0].notes, [{ level: 0, text: 'a skrev om Dagbok funktion' }]);
});

test('punkt som nämner Dagbok och månad är en punkt', () => {
  const s = parse('Kund AB Dagbok Oktober\n2026-10-01\n4h\n- uppdaterade Dagbok november');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].days[0].notes, [{ level: 0, text: 'uppdaterade Dagbok november' }]);
});

test('rubrik med känd månad avslutar pågående dag', () => {
  const s = parse('2026-10-01\n4h\n- a\nKund Dagbok November');
  assert.equal(s.length, 2);
  assert.equal(s[1].month, 11);
});

test('withHoursText räknar om och tar bort flaggan', () => {
  const d = withHoursText(oneDay('2026-11-02\n4h30\n- x'), '4h');
  assert.equal(d.minutes, 240);
  assert.ok(!d.parseFlags.includes(FLAG.INVALID_HOURS));
});

test('withHoursText åtgärdar saknade timmar och kan misslyckas', () => {
  const d = oneDay('2026-11-02\n- x');
  assert.ok(!withHoursText(d, '2h').parseFlags.includes(FLAG.MISSING_HOURS));
  assert.ok(withHoursText(d, 'hej').parseFlags.includes(FLAG.INVALID_HOURS));
  assert.deepEqual(d.parseFlags, [FLAG.MISSING_HOURS]); // originalet är oförändrat
});

test('withDateText räknar om och byter flagga', () => {
  const d = oneDay('2026-02-30\n4h');
  const fixed = withDateText(d, '2026-02-28');
  assert.equal(fixed.date, '2026-02-28');
  assert.ok(!fixed.parseFlags.includes(FLAG.INVALID_DATE));
  assert.ok(withDateText(fixed, 'x').parseFlags.includes(FLAG.INVALID_DATE));
});

test('datumrad med veckodag behåller dag och timmar och varnar', () => {
  const days = parse('2026-11-24\n6h\n- x\n2026-11-25 tisdag\n7h\n- a')[0].days;
  assert.equal(days.length, 2);
  const d = days[1];
  assert.deepEqual([d.dateText, d.date, d.minutes], ['2026-11-25', '2026-11-25', 420]);
  assert.deepEqual(d.notes, [{ level: 0, text: 'a' }]);
  assert.deepEqual(d.parseFlags, [FLAG.DATE_LINE_HAS_TEXT]);
  assert.deepEqual(days[0].notes, [{ level: 0, text: 'x' }]);
  assert.deepEqual(days[0].parseFlags, []);
});

test('timmar på datumraden läses och flaggas som info', () => {
  const days = parse('2026-11-24\n6h\n- x\n2026-11-25 7h\n- a')[0].days;
  assert.equal(days.length, 2);
  const d = days[1];
  assert.deepEqual([d.dateText, d.minutes, d.hoursText], ['2026-11-25', 420, '7h']);
  assert.deepEqual(d.notes, [{ level: 0, text: 'a' }]);
  assert.deepEqual(d.parseFlags, [FLAG.HOURS_ON_DATE_LINE]);
});

test('timmar på datumraden följda av vanlig text blir en anteckning', () => {
  const d = oneDay('2026-11-25  7,5 h \nfri text');
  assert.equal(d.minutes, 450);
  assert.deepEqual(d.notes, [{ level: 0, text: 'fri text' }]);
  assert.deepEqual(d.parseFlags, [FLAG.HOURS_ON_DATE_LINE, FLAG.NO_BULLET_MARKER]);
});

test('timmar utanför intervallet på datumraden blir ogiltiga timmar', () => {
  const d = oneDay('2026-11-25 25h\n- a');
  assert.equal(d.hoursText, '25h');
  assert.equal(d.minutes, null);
  assert.ok(d.parseFlags.includes(FLAG.INVALID_HOURS));
  assert.deepEqual(d.notes, [{ level: 0, text: 'a' }]);
});

test('datumrad med text och timmar ignorerar resten och läser nästa rad', () => {
  const d = oneDay('2026-11-25 tisdag 7h\n6h\n- a');
  assert.equal(d.minutes, 360);
  assert.deepEqual(d.parseFlags, [FLAG.DATE_LINE_HAS_TEXT]);
});

test('veckodag före datum läggs på men varnas', () => {
  const days = parse('2026-11-25\n7h\n- a\ntis 2026-11-26\n7h\n- b')[0].days;
  assert.equal(days.length, 1);
  const d = days[0];
  assert.equal(d.minutes, 420);
  assert.deepEqual(d.notes, [{ level: 0, text: 'a tis 2026-11-26 7h' }, { level: 0, text: 'b' }]);
  assert.ok(d.parseFlags.includes(FLAG.CONTINUATION_LINE));
  assert.ok(d.parseFlags.includes(FLAG.LOOKS_LIKE_DATE_OR_HOURS));
});

test('fortsättningsrad med bara timmar varnas', () => {
  const d = oneDay('2026-11-25\n7h\n- a\n3h');
  assert.deepEqual(d.notes, [{ level: 0, text: 'a 3h' }]);
  assert.deepEqual(d.parseFlags, [FLAG.CONTINUATION_LINE, FLAG.LOOKS_LIKE_DATE_OR_HOURS]);
});

test('första anteckning utan markör som innehåller datum varnas', () => {
  const d = oneDay('2026-11-25\n7h\ntis 2026-11-26');
  assert.deepEqual(d.notes, [{ level: 0, text: 'tis 2026-11-26' }]);
  assert.deepEqual(d.parseFlags, [FLAG.NO_BULLET_MARKER, FLAG.LOOKS_LIKE_DATE_OR_HOURS]);
});

test('punkt med datum eller timmar är en vanlig anteckning', () => {
  assert.deepEqual(oneDay('2026-11-25\n7h\n- möte 2026-11-26\n- 2h').parseFlags, []);
});

test('FLAG är fryst och har snake_case-värden för alla flaggor', () => {
  assert.ok(Object.isFrozen(FLAG));
  assert.equal(Object.keys(FLAG).length, 20);
  for (const [k, v] of Object.entries(FLAG)) assert.equal(v, k.toLowerCase());
});
