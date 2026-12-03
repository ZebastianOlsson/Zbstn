import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOURS_FORMAT_HINT, HOURS_OUT_OF_RANGE, checkHours, parseHours, hoursError, formatHours,
  parseKronor, formatKronor, parseIsoDate, MONTHS, monthName, parseMonthName,
  weekdayShort, dayOfWeek, todayIso, addDays, addMonths, lastDayOfMonth,
} from '../../js/core/format.js';

const NBSP = ' ';
const NNBSP = ' ';

test('parseHours godtar', () => {
  const cases = [['7', 420], ['7,5', 450], ['7.25', 435], ['4h', 240], ['4 h  ', 240], ['4H', 240],
    [' 4,5h', 270], ['0,01', 1], ['24', 1440], ['7.333', 440]];
  for (const [input, expected] of cases) assert.equal(parseHours(input), expected, input);
});

test('parseHours avvisar', () => {
  const bad = ['', '0', '-1', '24,5', '4h30', '4 timmar', 'abc', null, undefined, '1e3',
    '1234567890123456789012345678901234567890', '1000000000000000000000000000', '٤h'];
  for (const input of bad) assert.equal(parseHours(input), null, String(input));
});

test('checkHours klassar indata', () => {
  const cases = [['7', 'ok'], ['7,5h', 'ok'], ['24', 'ok'], ['25', 'range'], ['24,5', 'range'],
    ['0', 'range'], ['0,001', 'range'], ['0,008', 'range'], ['100h', 'range'],
    ['1234567890123456789012345678901234567890', 'range'], ['1000000000000000000000000000', 'range'],
    ['', 'nan'], [null, 'nan'], ['abc', 'nan'], ['-1', 'nan'], ['4h30', 'nan'], ['٤h', 'nan'], ['1e3', 'nan']];
  for (const [input, status] of cases) assert.equal(checkHours(input).status, status, String(input));
  assert.deepEqual(checkHours('7,5'), { status: 'ok', minutes: 450 });
  assert.deepEqual(checkHours('25'), { status: 'range', minutes: 0 });
  assert.equal(checkHours('0,0083333333333333333333').status, 'range'); // över 20 tecken
  assert.equal(checkHours('0,00833').status, 'range'); // 0,4998 minuter avrundas till 0
  assert.equal(checkHours('0,00834').status, 'ok');    // 0,5004 minuter avrundas till 1
  assert.equal(checkHours('0,008333333333333').status, 'range');  // 0,49999999999998 min
  assert.deepEqual(checkHours('0,0083333334'), { status: 'ok', minutes: 1 }); // 0,500000004 min
  assert.equal(parseHours('7,0083333334'), 421);                   // 420,500000004 min
  assert.equal(parseHours('7,008333333'), 420);
  assert.equal(parseHours('00007'), 420); assert.equal(parseHours('00000,5'), 30);
  assert.equal(parseHours('0000000000000000024'), 1440);
});

test('hoursError ger svenska meningar', () => {
  assert.equal(hoursError('ok'), null);
  assert.equal(hoursError('nan'), HOURS_FORMAT_HINT);
  assert.equal(hoursError('range'), HOURS_OUT_OF_RANGE);
  assert.equal(HOURS_FORMAT_HINT, 'Skriv timmar som 7 eller 7,5.');
  assert.equal(HOURS_OUT_OF_RANGE, 'Timmar måste vara mellan 0 och 24.');
});

test('formatHours', () => {
  const cases = [[480, '8 h'], [450, '7,5 h'], [455, '7,58 h'], [15, '0,25 h'], [0, '0 h'], [-450, '-7,5 h']];
  for (const [min, expected] of cases) assert.equal(formatHours(min), expected);
});

test('formatKronor', () => {
  const cases = [[100000, `1${NBSP}000,00 kr`], [4_250_000, `42${NBSP}500,00 kr`], [5, '0,05 kr'],
    [-12345, '-123,45 kr'], [123456789, `1${NBSP}234${NBSP}567,89 kr`], [-937_500, `-9${NBSP}375,00 kr`], [0, '0,00 kr']];
  for (const [ore, expected] of cases) assert.equal(formatKronor(ore), expected);
});

test('formatKronor kräver säkra heltal', () => {
  assert.throws(() => formatKronor(1.5), RangeError);
  assert.throws(() => formatKronor(NaN), RangeError);
});

test('parseKronor godtar', () => {
  const cases = [['1000', 100000], ['1 000', 100000], [`1${NBSP}000`, 100000], ['1000,50', 100050],
    ['1000.5', 100050], ['1 000 kr', 100000], [`1${NNBSP}000`, 100000], ['100000000', 10_000_000_000],
    [' 1 000 kr', 100000], ['5KR', 500], ['0,05', 5]];
  for (const [input, expected] of cases) assert.equal(parseKronor(input), expected, input);
});

test('parseKronor avvisar', () => {
  const bad = ['', '-5', '10,555', 'tio', '100000001', '100000000,01', '١٢', null,
    '1234567890123456789012345678901', '1000000000000000000000000000'];
  for (const input of bad) assert.equal(parseKronor(input), null, String(input));
});

test('lokalt idag, inte UTC', () => {   // körs med TZ=Europe/Stockholm
  assert.equal(todayIso(new Date('2026-12-03T23:30:00Z')), '2026-12-04');
  assert.equal(todayIso(new Date('2026-07-01T22:30:00Z')), '2026-07-02');
  assert.equal(todayIso(new Date('2026-12-03T23:30:00Z')).length, 10);
});

test('parseIsoDate', () => {
  assert.equal(parseIsoDate('2026-02-30'), null); assert.equal(parseIsoDate(' 2026-11-25 '), '2026-11-25');
  assert.equal(parseIsoDate('2026-1-5'), null); assert.equal(parseIsoDate('25/11/2026'), null);
  assert.equal(parseIsoDate('2028-02-29'), '2028-02-29'); assert.equal(parseIsoDate('2026-02-29'), null);
  assert.equal(parseIsoDate('2026-13-01'), null); assert.equal(parseIsoDate(null), null);
});

test('dagräkning', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01'); assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28'); assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-01-15', -2), '2025-11-15');
  assert.equal(lastDayOfMonth(2028, 2), '2028-02-29'); assert.equal(lastDayOfMonth(2026, 12), '2026-12-31');
});

test('månader och veckodagar', () => {
  assert.equal(MONTHS.length, 12);
  assert.equal(monthName(1), 'januari'); assert.equal(monthName(12), 'december');
  assert.equal(parseMonthName('November'), 11); assert.equal(parseMonthName(' oktober '), 10);
  assert.equal(parseMonthName('Movember'), null);
  assert.equal(weekdayShort('2026-12-03'), 'tor'); assert.equal(weekdayShort('2026-12-07'), 'mån');
  assert.equal(weekdayShort('2026-12-06'), 'sön'); assert.equal(dayOfWeek('2026-12-06'), 0);
  assert.equal(dayOfWeek('2026-12-05'), 6); assert.equal(weekdayShort('2026-12-05'), 'lör');
});
