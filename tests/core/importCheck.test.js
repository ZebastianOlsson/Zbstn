import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG, parseDiary } from '../../js/core/diary.js';
import {
  CHOICE_NEW, CHOICE_NONE, defaultProjectId, excludesByDefault, flagLabel, flagMessage, flagSeverity,
  hasError, hasTarget, importTotals, isBlocked, isIncluded, needsProject, validateImport,
} from '../../js/core/importCheck.js';

const ctx = (over = {}) => ({
  today: '2026-12-03',
  projectForSection: () => 1,
  existsInDatabase: () => false,
  newCustomerForSection: () => null,
  ...over,
});
const validate = (text, over) => validateImport(parseDiary(text), ctx(over));

const FIXTURE = [
  'Kund AB Dagbok Oktober (Fakturerad)',
  '2026-10-01', '4h', '- planerade veckan', '',
  '2026-10-02', '6h', '- skrev testfall', '',
  'Kund AB Dagbok November',
  '2026-11-09', '4h', '- genomgång', '',
  '2020-11-10', '5h', '- granskning', '',
  '2026-11-11', '6h', '- rättningar', '',
].join('\n');
const preview = (over) => validate(FIXTURE, over);

// --- flaggor ---
const ALL = Object.values(FLAG);

test('allvar och förval per flagga är fastlagda', () => {
  assert.deepEqual(ALL.filter((f) => flagSeverity(f) === 'error'), [FLAG.INVALID_DATE, FLAG.MISSING_HOURS, FLAG.INVALID_HOURS]);
  assert.deepEqual(ALL.filter((f) => flagSeverity(f) === 'info'),
    [FLAG.WEEKEND, FLAG.CONTINUATION_LINE, FLAG.NO_BULLET_MARKER, FLAG.HOURS_ON_DATE_LINE]);
  assert.equal(ALL.filter((f) => flagSeverity(f) === 'warning').length, 13);
  assert.deepEqual(ALL.filter(excludesByDefault),
    [FLAG.INVALID_DATE, FLAG.MISSING_HOURS, FLAG.INVALID_HOURS, FLAG.DUPLICATE_IN_PASTE, FLAG.ALREADY_IN_DATABASE,
      FLAG.SHEET_SAYS_INVOICED]);
});

test('nya flaggor har de avtalade svenska texterna', () => {
  assert.equal(flagMessage(FLAG.HOURS_ON_DATE_LINE), 'Timmarna stod på datumraden');
  assert.equal(flagLabel(FLAG.HOURS_ON_DATE_LINE), 'Timmar på datumraden');
  assert.equal(flagMessage(FLAG.DATE_LINE_HAS_TEXT), 'Datumraden har extra text som inte lästes in');
  assert.equal(flagLabel(FLAG.DATE_LINE_HAS_TEXT), 'Text efter datum');
  assert.equal(flagMessage(FLAG.LOOKS_LIKE_DATE_OR_HOURS), 'En rad i anteckningarna ser ut som ett datum eller timmar – kontrollera');
  assert.equal(flagLabel(FLAG.LOOKS_LIKE_DATE_OR_HOURS), 'Kontrollera rad');
});

test('varje flagga har svensk text och kort etikett', () => {
  assert.equal(ALL.length, 20);
  for (const f of ALL) {
    assert.ok(flagMessage(f).trim() !== '' && flagMessage(f) !== f);
    assert.ok(flagLabel(f).trim() !== '' && flagLabel(f) !== f);
    assert.ok(flagLabel(f).length <= flagMessage(f).length + 10);
  }
  assert.equal(flagLabel(FLAG.YEAR_DEVIATES), 'Årtalet avviker');
  assert.throws(() => flagLabel('finns_inte'), RangeError);
});

// --- validering ---
test('fel år flaggas som år och ordning', () => {
  const row = preview().sections[1].rows[1];
  assert.ok(row.flags.includes(FLAG.YEAR_DEVIATES));
  assert.ok(row.flags.includes(FLAG.OUT_OF_ORDER));
  assert.equal(row.includeByDefault, true);
});

test('grannar till fel år är inte i fel ordning', () => {
  const rows = preview().sections[1].rows;
  assert.ok(!rows[0].flags.includes(FLAG.OUT_OF_ORDER));
  assert.ok(!rows[2].flags.includes(FLAG.OUT_OF_ORDER));
});

const outOfOrder = (text) => validate(text).sections[0].rows.map((r) => r.flags.includes(FLAG.OUT_OF_ORDER));

test('för sent fel år flaggar bara den dagen', () => {
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-09\n4h\n- a\n\n2027-11-10\n5h\n- b\n\n2026-11-11\n6h\n- c\n'),
    [false, true, false]);
});

test('bara det avvikande datumet flaggas som fel ordning', () => {
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-02\n1h\n2026-11-20\n1h\n2026-11-03\n1h\n2026-11-04\n1h'),
    [false, true, false, false]);
});

test('fel datum först i sektionen flaggar bara den dagen', () => {
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-20\n4h\n- a\n\n2026-11-09\n5h\n- b\n\n2026-11-10\n6h\n- c\n\n2026-11-11\n6h\n- d\n'),
    [true, false, false, false]);
});

test('fel datum sist i sektionen flaggar bara den dagen', () => {
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-09\n4h\n- a\n\n2026-11-10\n5h\n- b\n\n2026-11-11\n6h\n- c\n\n2026-11-02\n6h\n- d\n'),
    [false, false, false, true]);
});

test('lika långa följder: den som slutar sist behålls', () => {
  // [10, 11, 5, 6]: två följder av längd 2; den sista (5, 6) behålls.
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-10\n1h\n2026-11-11\n1h\n2026-11-05\n1h\n2026-11-06\n1h'),
    [true, true, false, false]);
});

test('lika datum räknas som icke-avtagande', () => {
  assert.deepEqual(outOfOrder('Kund AB Dagbok November\n2026-11-02\n1h\n2026-11-02\n1h\n2026-11-03\n1h'), [false, false, false]);
});

test('sektionens år är majoriteten', () => assert.equal(preview().sections[1].year, 2026));

test('årsstryk: lika många ger senaste året, inga datum ger null', () => {
  assert.equal(validate('Kund AB Dagbok November\n2025-11-09\n4h\n- a\n\n2026-11-10\n5h\n- b\n').sections[0].year, 2026);
  assert.equal(validate('Kund AB Dagbok November\nfel\n4h\n- a\n').sections[0].year, null);
});

test('omimport markerar alla som finns redan och väljer bort dem', () => {
  const rows = preview({ existsInDatabase: () => true }).sections.flatMap((s) => s.rows);
  assert.ok(rows.length > 0);
  for (const r of rows) {
    assert.ok(r.flags.includes(FLAG.ALREADY_IN_DATABASE));
    assert.equal(r.includeByDefault, false);
  }
});

test('dubblett i texten flaggar bara den andra', () => {
  const rows = validate('Kund AB Dagbok Oktober\n2026-10-01\n4h\n- a\n\n2026-10-01\n3h\n- b\n').sections[0].rows;
  assert.deepEqual(rows[0].flags, []);
  assert.ok(rows[1].flags.includes(FLAG.DUPLICATE_IN_PASTE));
  assert.equal(rows[0].includeByDefault, true);
  assert.equal(rows[1].includeByDefault, false);
});

const TWO = 'A AB Dagbok Oktober\n2026-10-01\n4h\n- a\n\nB AB Dagbok Oktober\n2026-10-01\n3h\n- b\n';
const dupIn = (p, s) => p.sections[s].rows[0].flags.includes(FLAG.DUPLICATE_IN_PASTE);

test('dubblett över sektioner med samma projekt flaggas', () => {
  const p = validate(TWO);
  assert.equal(dupIn(p, 0), false);
  assert.equal(dupIn(p, 1), true);
});

test('sektioner utan mål jämförs bara med sig själva', () => {
  const p = validate(TWO, { projectForSection: () => null });
  assert.equal(dupIn(p, 0), false);
  assert.equal(dupIn(p, 1), false);
});

test('ny kund med samma namn (utan skiftläge och blanksteg) ger dubblett', () => {
  const p = validate(TWO, { projectForSection: () => null, newCustomerForSection: (s) => (s === 0 ? 'Kund AB' : ' kund ab ') });
  assert.equal(dupIn(p, 0), false);
  assert.equal(dupIn(p, 1), true);
  assert.equal(p.sections[1].rows[0].includeByDefault, false);
});

test('ny kund med olika namn är inte dubbletter', () => {
  const p = validate(TWO, { projectForSection: () => null, newCustomerForSection: (s) => (s === 0 ? 'Kund AB' : 'Annan kund') });
  assert.equal(dupIn(p, 0), false);
  assert.equal(dupIn(p, 1), false);
});

test('ny kund kontrolleras inte mot databasen och skiljer sig från projekt', () => {
  const p = validate(TWO, {
    projectForSection: (s) => (s === 0 ? 1 : null),
    newCustomerForSection: (s) => (s === 1 ? 'Kund AB' : null),
    existsInDatabase: () => true,
  });
  assert.ok(p.sections[0].rows[0].flags.includes(FLAG.ALREADY_IN_DATABASE));
  assert.deepEqual(p.sections[1].rows[0].flags, []);
});

test('befintligt projekt väger tyngre än nytt kundnamn', () => {
  const p = validate(TWO, { projectForSection: () => 7, newCustomerForSection: (s) => (s === 0 ? 'X' : 'Y') });
  assert.equal(dupIn(p, 1), true);
});

test('månad som avviker från rubriken flaggas', () => {
  assert.ok(validate('Kund AB Dagbok Oktober\n2026-11-02\n4h\n- a\n').sections[0].rows[0].flags.includes(FLAG.MONTH_DEVIATES));
});

test('framtida datum flaggas', () => {
  assert.ok(validate('Kund AB Dagbok December\n2026-12-04\n4h\n- a\n').sections[0].rows[0].flags.includes(FLAG.FUTURE_DATE));
  assert.ok(!validate('Kund AB Dagbok December\n2026-12-03\n4h\n- a\n').sections[0].rows[0].flags.includes(FLAG.FUTURE_DATE));
});

test('mer än 14 timmar flaggas men tas med', () => {
  const row = validate('Kund AB Dagbok Oktober\n2026-10-01\n15h\n- a\n').sections[0].rows[0];
  assert.ok(row.flags.includes(FLAG.TOO_MANY_HOURS));
  assert.equal(row.includeByDefault, true);
  assert.ok(!validate('Kund AB Dagbok Oktober\n2026-10-01\n14h\n- a\n').sections[0].rows[0].flags.includes(FLAG.TOO_MANY_HOURS));
});

test('helg är info och tas med', () => {
  const row = validate('Kund AB Dagbok Oktober\n2026-10-03\n4h\n- a\n').sections[0].rows[0];
  assert.ok(row.flags.includes(FLAG.WEEKEND));
  assert.equal(row.includeByDefault, true);
  assert.ok(validate('Kund AB Dagbok Oktober\n2026-10-04\n4h\n- a\n').sections[0].rows[0].flags.includes(FLAG.WEEKEND));
  assert.ok(!validate('Kund AB Dagbok Oktober\n2026-10-05\n4h\n- a\n').sections[0].rows[0].flags.includes(FLAG.WEEKEND));
});

test('fel väljer bort och blockerar', () => {
  const p = validate('Kund AB Dagbok Oktober\n2026-10-01\nxyz\n- a\n');
  const row = p.sections[0].rows[0];
  assert.ok(row.flags.includes(FLAG.INVALID_HOURS));
  assert.equal(row.includeByDefault, false);
  assert.equal(isBlocked(p, () => true, () => true), true);
  assert.equal(isBlocked(p, () => false, () => true), false);
  assert.equal(isBlocked(preview(), () => true, () => true), false);
});

test('ogiltigt datum hoppar över datumkontroller', () => {
  assert.deepEqual(validate('Kund AB Dagbok Oktober\n2026-13-45\n4h\n- a\n').sections[0].rows[0].flags, [FLAG.INVALID_DATE]);
});

test('flaggor: tolkningsflaggor först, sedan valideringsflaggor, utan dubbletter', () => {
  const row = validate('Kund AB Dagbok Oktober\n2026-11-07\n15h\n- a\n').sections[0].rows[0];
  assert.deepEqual(row.flags, [FLAG.MONTH_DEVIATES, FLAG.TOO_MANY_HOURS, FLAG.WEEKEND]);
  const day = { ...row.day, parseFlags: [FLAG.WEEKEND] };
  const p = validateImport({ sections: [{ ...parseDiary('Kund AB Dagbok November\n2026-11-07\n1h').sections[0], days: [day] }] }, ctx());
  assert.deepEqual(p.sections[0].rows[0].flags.filter((f) => f === FLAG.WEEKEND), [FLAG.WEEKEND]);
});

test('rubrik som anger fakturerad ger sektionsvarning', () => {
  assert.ok(validate('Kund AB Dagbok Oktober (Fakturerad)\n2026-10-01\n4h\n- a\n').sections[0].sectionFlags.includes(FLAG.HEADER_SAYS_INVOICED));
});

test('sektionsflaggor innehåller radproblem', () => {
  const parsed = parseDiary(FIXTURE);
  const p = validateImport(parsed, ctx());
  assert.deepEqual(p.sections.map((s) => s.sectionFlags.filter((f) => f !== FLAG.HEADER_SAYS_INVOICED)),
    parsed.sections.map((s) => s.lineIssues.map((i) => i.flag)));
  assert.deepEqual(p.sections[0].sectionFlags, [FLAG.HEADER_SAYS_INVOICED]);
  const issues = validate('Kund AB Dagbok Foo\nlös rad\n2026-10-01\n4h\n- a\n').sections[0].sectionFlags;
  assert.deepEqual(issues, [FLAG.UNKNOWN_MONTH, FLAG.UNRECOGNIZED_LINE]);
});

// --- urval ---
const DIARY = 'Kund AB Dagbok Oktober\n2026-10-01\n4h\n- a\n2026-10-02\n\n- b\n';

test('felrad tas aldrig med, inte ens när den kryssats', () => {
  const bad = validate(DIARY).sections[0].rows[1];
  assert.equal(hasError(bad), true);
  assert.equal(isIncluded(bad, true), false);
  assert.equal(isIncluded(bad, null), false);
});

test('kryss går före förval för rader utan fel', () => {
  const good = validate(DIARY, { existsInDatabase: () => true }).sections[0].rows[0];
  assert.equal(good.includeByDefault, false);
  assert.equal(isIncluded(good, null), false);
  assert.equal(isIncluded(good, true), true);
  const def = validate(DIARY).sections[0].rows[0];
  assert.equal(isIncluded(def, null), true);
  assert.equal(isIncluded(def, false), false);
});

test('tagen dag utan mål blockerar', () => {
  const p = validate(DIARY);
  const inc = (r) => isIncluded(r, null);
  assert.equal(needsProject(p.sections[0], inc, false), true);
  assert.equal(isBlocked(p, inc, () => false), true);
  assert.equal(isBlocked(p, inc, () => true), false);
});

test('sektion utan valda dagar blockerar inte utan mål', () => {
  const p = validate(DIARY);
  assert.equal(needsProject(p.sections[0], () => false, false), false);
  assert.equal(isBlocked(p, () => false, () => false), false);
});

test('vald felrad blockerar även med mål', () => {
  assert.equal(isBlocked(validate(DIARY), () => true, () => true), true);
});

test('sectionHasTargetFn får sektionsindex', () => {
  const p = validate(TWO);
  const asked = [];
  isBlocked(p, () => true, (i) => { asked.push(i); return true; });
  assert.deepEqual(asked, [0, 1]);
});

test('hasTarget-regler', () => {
  const cases = [
    [CHOICE_NONE, false, null, false],
    [CHOICE_NONE, true, 5, false],
    ['7', false, null, false],
    ['7', false, 5, true],
    [CHOICE_NEW, true, null, true],
    [CHOICE_NEW, false, null, false],
  ];
  for (const [choice, canCreate, project, expected] of cases) {
    assert.equal(hasTarget(choice, canCreate, project), expected, JSON.stringify([choice, canCreate, project]));
  }
});

// --- summering ---
const SUM = () => validate('Kund AB Dagbok Oktober\n2026-10-01\n7,5h\n- a\n2026-10-02\n1h\n- b\n2026-10-05\n0,5h\n- c\n');

test('summering räknar valda rader och minuter', () => {
  const t = importTotals(SUM(), (r) => r.day.date !== '2026-10-02');
  assert.deepEqual(t, {
    included: 2, total: 3, minutes: 480,
    footerText: '2 av 3 dagar valda · 8 h', buttonText: 'Importera 2 dagar', doneText: 'Importerade 2 dagar (8 h).',
  });
});

test('3 av 5 dagar', () => {
  const p = validate('Kund AB Dagbok Oktober\n2026-10-01\n7,5h\n2026-10-02\n7,5h\n2026-10-05\n7,5h\n2026-10-06\n1h\n2026-10-07\n1h');
  assert.equal(importTotals(p, (r) => r.dayIndex < 3).footerText, '3 av 5 dagar valda · 22,5 h');
  assert.equal(importTotals(p, (r) => r.dayIndex < 3).buttonText, 'Importera 3 dagar');
});

test('singular av dag', () => {
  const t = importTotals(SUM(), (r) => r.dayIndex === 0);
  assert.equal(t.buttonText, 'Importera 1 dag');
  assert.equal(t.doneText, 'Importerade 1 dag (7,5 h).');
});

test('förvalt projekt föredrar Löpande, sedan första', () => {
  assert.equal(defaultProjectId([{ id: 1, name: 'Annat' }, { id: 2, name: 'Löpande' }], 'Löpande'), 2);
  assert.equal(defaultProjectId([{ id: 1, name: 'Annat' }, { id: 2, name: 'Tredje' }], 'Löpande'), 1);
  assert.equal(defaultProjectId([{ id: 1, name: 'LÖPANDE' }], 'Löpande'), 1);
  assert.equal(defaultProjectId([], 'Löpande'), null);
});

test('SHEET_SAYS_INVOICED är en varning som är urkryssad som standard', () => {
  assert.equal(flagSeverity(FLAG.SHEET_SAYS_INVOICED), 'warning');
  assert.equal(excludesByDefault(FLAG.SHEET_SAYS_INVOICED), true);
  assert.equal(flagLabel(FLAG.SHEET_SAYS_INVOICED), 'Fakturerad i arket');
  assert.equal(flagMessage(FLAG.SHEET_SAYS_INVOICED), 'Raden har status Fakturerad i kalkylarket');
});
