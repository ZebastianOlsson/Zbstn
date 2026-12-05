import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG } from '../../js/core/diary.js';
import { parseDiary } from '../../js/core/diary.js';
import { parseTsv, looksLikeSheetPaste, parseSheetPaste, parseSheetRows, parseSheetValues, DIARY_REQUIRED_HEADERS } from '../../js/core/sheetPaste.js';
import { addDays } from '../../js/core/format.js';

const HEADER = 'Kund\tDatum\tMånad\tTimmar\tBelopp exkl. moms (kr)\tAnteckningar';
const rowOf = (...cells) => cells.join('\t');
const only = (text) => parseSheetPaste(text).sections.flatMap((s) => s.days);

test('parseTsv: citerad cell med radbrytning, tabb och dubblerat citattecken', () => {
  assert.deepEqual(parseTsv('a\t"rad 1\nrad 2\t""x"""\r\nb\tc'), [['a', 'rad 1\nrad 2\t"x"'], ['b', 'c']]);
});

test('parseTsv: radslut, BOM, avslutande radbrytning och citattecken mitt i en cell', () => {
  assert.deepEqual(parseTsv('﻿a\tb\rc\td\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTsv('a\t5" skärm\tc'), [['a', '5" skärm', 'c']]);
  assert.deepEqual(parseTsv(''), []);
});

test('parseTsv: citat som aldrig avslutas ger resten av texten som en cell', () => {
  assert.deepEqual(parseTsv('a\t"rad 1\nrad 2\tc'), [['a', 'rad 1\nrad 2\tc']]);
});

test('looksLikeSheetPaste känner igen rubrikrad och datumrad, inte dagbok', () => {
  assert.equal(looksLikeSheetPaste('Datum\tKund\tTimmar'), true);
  assert.equal(looksLikeSheetPaste('2026-09-01\tKund AB\t4,0'), true);
  assert.equal(looksLikeSheetPaste('Kund AB Dagbok september\n2026-09-01\n4h\n- a'), false);
  assert.equal(looksLikeSheetPaste('2026-09-01\t4h'), false);
  assert.equal(looksLikeSheetPaste(''), false);
});

test('rubrikrad utan Datum eller Timmar är fortfarande en inklistring och ger felflaggor', () => {
  const text = 'Kund\tAnteckningar\tStatus\nKund AB\t- a\t';
  assert.equal(looksLikeSheetPaste(text), true);
  const [day] = only(text);
  assert.deepEqual(day.parseFlags, [FLAG.INVALID_DATE, FLAG.MISSING_HOURS]);
  assert.equal(day.lineNumber, 2);
});

test('rubrikrad med Kund först känns igen; tabb på första dagboksraden utan rubriknamn gör det inte', () => {
  assert.equal(looksLikeSheetPaste('Kund\tDatum\tTimmar'), true);
  assert.equal(looksLikeSheetPaste('Kund AB\tDagbok\toktober\n2026-10-01\n4h\n- a'), false);
});

test('rubrikrad i valfri ordning och extra kolumner ignoreras', () => {
  const text = [HEADER, rowOf('Kund AB', '2026-09-01', 'september', '4,0', '4000', '- gick igenom specifikationen')].join('\n');
  const { sections } = parseSheetPaste(text);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].customerName, 'Kund AB');
  assert.equal(sections[0].month, 9);
  assert.equal(sections[0].status, 'none');
  assert.deepEqual(sections[0].lineIssues, []);
  const [day] = sections[0].days;
  assert.equal(day.date, '2026-09-01');
  assert.equal(day.dateText, '2026-09-01');
  assert.equal(day.hoursText, '4,0');
  assert.equal(day.minutes, 240);
  assert.deepEqual(day.notes, [{ level: 0, text: 'gick igenom specifikationen' }]);
  assert.deepEqual(day.parseFlags, []);
});

test('rubriker matchas utan hänsyn till skiftläge och blanksteg', () => {
  const text = ' TIMMAR \t datum\tKUND\n7,5\t2026-09-02\tKund AB';
  const [day] = only(text);
  assert.equal(day.minutes, 450);
  assert.equal(day.date, '2026-09-02');
});

test('utan rubrikrad gäller A–E', () => {
  const text = rowOf('2026-09-01', ' Kund AB ', '7,5', '"- ett\n- två"', 'Fakturerad');
  const { sections } = parseSheetPaste(text);
  assert.equal(sections[0].customerName, 'Kund AB');
  const [day] = sections[0].days;
  assert.equal(day.minutes, 450);
  assert.deepEqual(day.notes.map((n) => n.text), ['ett', 'två']);
  assert.deepEqual(day.parseFlags, [FLAG.SHEET_SAYS_INVOICED]);
});

test('grupperar per kund och månad i ordning efter första förekomst', () => {
  const text = [
    rowOf('2026-09-01', 'Kund AB', '4'),
    rowOf('2026-09-02', 'Exempelkund AB', '4'),
    rowOf('2026-10-01', 'Kund AB', '4'),
    rowOf('2026-09-03', 'Kund AB', '4'),
  ].join('\n');
  const { sections } = parseSheetPaste(text);
  assert.deepEqual(sections.map((s) => [s.customerName, s.month, s.days.length]),
    [['Kund AB', 9, 2], ['Exempelkund AB', 9, 1], ['Kund AB', 10, 1]]);
  assert.deepEqual(sections.map((s) => s.lineNumber), [1, 2, 3]);
});

test('timmar 4,0 blir 240 minuter; tom timcell ger MISSING_HOURS', () => {
  const text = [
    rowOf('2026-09-01', 'Kund AB', '4,0'),
    rowOf('2026-09-02', 'Kund AB', ''),
    rowOf('2026-09-03', 'Kund AB', 'abc'),
    rowOf('2026-09-04', 'Kund AB', '4.5'),
  ].join('\n');
  const days = only(text);
  assert.equal(days[0].minutes, 240);
  assert.equal(days[1].minutes, null);
  assert.deepEqual(days[1].parseFlags, [FLAG.MISSING_HOURS]);
  assert.deepEqual(days[2].parseFlags, [FLAG.INVALID_HOURS]);
  assert.equal(days[3].minutes, 270);
});

test('anteckningar blir punkter med nivåer, som i dagboken', () => {
  const text = `2026-09-01\tKund AB\t4\t"- a\n  - b\nfortsättning"`;
  const [day] = only(text);
  assert.deepEqual(day.notes, [{ level: 0, text: 'a' }, { level: 1, text: 'b fortsättning' }]);
  assert.deepEqual(day.parseFlags, [FLAG.CONTINUATION_LINE]);
});

test('anteckning utan punkttecken blir en punkt', () => {
  const [day] = only('2026-09-01\tKund AB\t4\tgick igenom specifikationen');
  assert.deepEqual(day.notes, [{ level: 0, text: 'gick igenom specifikationen' }]);
  assert.deepEqual(day.parseFlags, [FLAG.NO_BULLET_MARKER]);
});

test('rad med Status Fakturerad får SHEET_SAYS_INVOICED', () => {
  const text = [
    'Datum\tKund\tTimmar\tAnteckningar\tStatus',
    rowOf('2026-09-01', 'Kund AB', '4', '- a', '  fakturerad '),
    rowOf('2026-09-02', 'Kund AB', '4', '- b', 'Ej fakturerad'),
    rowOf('2026-09-03', 'Kund AB', '4', '- c', ''),
  ].join('\r\n');
  const days = only(text);
  assert.deepEqual(days.map((d) => d.parseFlags.includes(FLAG.SHEET_SAYS_INVOICED)), [true, false, false]);
  assert.deepEqual(days.map((d) => d.lineNumber), [2, 3, 4]);
});

test('helt tomma rader hoppas över även om formelkolumner har värden', () => {
  const text = [
    'Datum\tKund\tTimmar\tAnteckningar\tVecka',
    rowOf('2026-09-01', 'Kund AB', '4', '- a', '36'),
    rowOf('', '', '', '', '36'),
    '',
    rowOf('2026-09-02', 'Kund AB', '4', '- b', '36'),
  ].join('\n');
  const days = only(text);
  assert.equal(days.length, 2);
  assert.deepEqual(days.map((d) => d.lineNumber), [2, 5]);
});

test('ogiltigt datum ger egen sektion med month null och INVALID_DATE', () => {
  const text = [rowOf('2026-09-01', 'Kund AB', '4'), rowOf('2026-13-45', 'Kund AB', '4'), rowOf('', 'Kund AB', '4')].join('\n');
  const { sections } = parseSheetPaste(text);
  assert.deepEqual(sections.map((s) => [s.customerName, s.month, s.days.length]), [['Kund AB', 9, 1], ['Kund AB', null, 2]]);
  assert.deepEqual(sections[1].days[0].parseFlags, [FLAG.INVALID_DATE]);
  assert.equal(sections[1].days[0].date, null);
  assert.equal(sections[1].days[0].dateText, '2026-13-45');
});

test('tom kundcell ger customerName null', () => {
  const [section] = parseSheetPaste(rowOf('2026-09-01', '  ', '4')).sections;
  assert.equal(section.customerName, null);
});

test('rader med färre celler än kolumnerna kraschar inte', () => {
  const [day] = only('Datum\tKund\tTimmar\tAnteckningar\n2026-09-01');
  assert.deepEqual(day.parseFlags, [FLAG.MISSING_HOURS]);
  assert.deepEqual(day.notes, []);
});

test('parseTsv: cell som bara är ett citattecken', () => {
  assert.deepEqual(parseTsv('a\t""""\tb'), [['a', '"', 'b']]);
});

test('samma kund i samma månad olika år ger två sektioner', () => {
  const text = [
    rowOf('2025-10-01', 'Kund AB', '4'),
    rowOf('2026-10-01', 'Kund AB', '4'),
    rowOf('2026-10-02', 'Kund AB', '4'),
  ].join('\n');
  const { sections } = parseSheetPaste(text);
  assert.deepEqual(sections.map((s) => [s.customerName, s.month, s.days.map((d) => d.date)]),
    [['Kund AB', 10, ['2025-10-01']], ['Kund AB', 10, ['2026-10-01', '2026-10-02']]]);
});

test('dagbok med tomma celler efter datumet tolkas fortfarande som dagbok', () => {
  const text = '2026-09-01\t\t\n4h\n- a';
  assert.equal(looksLikeSheetPaste(text), false);
  const [day] = parseDiary(text).sections[0].days;
  assert.equal(day.minutes, 240);
  assert.deepEqual(day.notes, [{ level: 0, text: 'a' }]);
});

test('markering som börjar med en rad med bara formelkolumner känns igen', () => {
  const text = ['\t\t\t\t\t0,00 kr', rowOf('2026-09-01', 'Kund AB', '4', '- a', '', '36')].join('\n');
  assert.equal(looksLikeSheetPaste(text), true);
  const { sections } = parseSheetPaste(text);
  assert.deepEqual(sections.map((s) => [s.customerName, s.days[0].lineNumber]), [['Kund AB', 2]]);
});

test('missingStatus: rubrik utan Status, rader som inte når kolumn E, och med Status', () => {
  assert.equal(parseSheetPaste('Datum\tKund\tTimmar\n2026-09-01\tKund AB\t4').missingStatus, true);
  assert.equal(parseSheetPaste('2026-09-01\tKund AB\t4\t- a').missingStatus, true);
  assert.equal(parseSheetPaste('2026-09-01\tKund AB\t4\t- a\t').missingStatus, false);
  assert.equal(parseSheetPaste('Datum\tKund\tTimmar\tStatus\n2026-09-01\tKund AB\t4\t').missingStatus, false);
});

// ---- parseSheetRows och parseSheetValues ----

const VALUE_HEADER = ['Kund', 'Datum', 'Månad', 'Vecka', 'Timmar', 'Belopp exkl. moms (kr)', 'Anteckningar', 'Status'];
const daysOf = (result) => result.sections.flatMap((s) => s.days);

test('parseSheetRows ger samma resultat som parseSheetPaste', () => {
  const text = [HEADER, rowOf('Exempelkunden AB', '2026-11-03', 'november', '7,5', '', '- a\n- b')].join('\n');
  assert.deepEqual(parseSheetRows(parseTsv(text)), parseSheetPaste(text));
});

test('parseSheetValues: serienummer blir datum, även med decimaler', () => {
  const expected = addDays('1899-12-30', 46000);
  for (const serial of [46000, 46000.75]) {
    const result = parseSheetValues([VALUE_HEADER, ['Exempelkunden AB', serial, '', '', 7.5, '', '', '']]);
    assert.equal(daysOf(result)[0].date, expected);
  }
});

test('parseSheetValues: textdatum, timmar, tomma celler och anteckningar', () => {
  const result = parseSheetValues([VALUE_HEADER,
    ['Exempelkunden AB', '2026-11-03', 'november', 45, 7.5, 1234, '- a\n- b', null],
    ['Exempelkunden AB', '2026-11-04', '', '', 4, '', '', '']]);
  assert.equal(result.sheet, true);
  assert.deepEqual(result.missingHeaders, []);
  const [d1, d2] = daysOf(result);
  assert.equal(d1.date, '2026-11-03');
  assert.equal(d1.minutes, 450);
  assert.equal(d1.notes.length, 2);
  assert.equal(d2.minutes, 240);
  assert.equal(d2.notes.length, 0);
  assert.equal(result.missingStatus, false);
});

test('parseSheetValues: tom cell och null blir tom text', () => {
  const result = parseSheetValues([['Datum', 'Kund', 'Timmar'], [null, '', undefined]]);
  assert.deepEqual(result.sections, []);
  const second = parseSheetValues([['Datum', 'Kund', 'Timmar'], ['2026-11-03', null, '']]);
  assert.equal(daysOf(second)[0].minutes, null);
  assert.equal(second.sections[0].customerName, null);
});

test('parseSheetValues: tal utanför datumgränserna blir text och visas som ogiltigt datum', () => {
  const result = parseSheetValues([['Datum', 'Kund', 'Timmar'], [0, 'Kund B', 4], [3000000, 'Kund B', 4]]);
  const days = daysOf(result);
  assert.equal(days.length, 2);
  assert.equal(days[0].date, null);
  assert.equal(days[0].dateText, '0');
  assert.equal(days[1].dateText, '3000000');
});

test('parseSheetValues: saknad rubrik ger missingHeaders och inga sektioner', () => {
  const result = parseSheetValues([['Datum', 'Kund'], ['2026-11-03', 'Kund B']]);
  assert.deepEqual(result, { sections: [], sheet: true, missingStatus: false, missingHeaders: ['Timmar'] });
  assert.deepEqual(parseSheetValues([]).missingHeaders, DIARY_REQUIRED_HEADERS);
});

test('parseSheetValues: rubriker jämförs utan skiftläge och blanksteg', () => {
  const result = parseSheetValues([[' DATUM ', 'kund', ' Timmar'], ['2026-11-03', 'Kund B', 4]]);
  assert.deepEqual(result.missingHeaders, []);
  assert.equal(daysOf(result)[0].minutes, 240);
});

test('parseSheetValues: Status Fakturerad ger flaggan', () => {
  const result = parseSheetValues([VALUE_HEADER, ['Kund B', '2026-11-03', '', '', 4, '', '', 'Fakturerad']]);
  assert.ok(daysOf(result)[0].parseFlags.includes(FLAG.SHEET_SAYS_INVOICED));
});
