import { divRound } from './math.js';

export const HOURS_FORMAT_HINT = 'Skriv timmar som 7 eller 7,5.';
export const HOURS_OUT_OF_RANGE = 'Timmar måste vara mellan 0 och 24.';

const MAX_INPUT_LENGTH = 20;
const MAX_MINUTES = 1440;
const MAX_ORE = 10_000_000_000; // 100 000 000 kr
const HOURS_PATTERN = /^([0-9]+(?:[.,][0-9]+)?)\s*[hH]?$/;
const KRONOR_PATTERN = /^[0-9]+(?:[.,][0-9]{1,2})?$/;
const ISO_PATTERN = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

// ---- Timmar ----

export function checkHours(text) {
  const none = (status) => ({ status, minutes: 0 });
  if (typeof text !== 'string') return none('nan');
  const trimmed = text.trim();
  const match = HOURS_PATTERN.exec(trimmed);
  if (!match) return none('nan');
  if (trimmed.length > MAX_INPUT_LENGTH) return none('range');

  const [rawWhole, fraction = ''] = match[1].replace(',', '.').split('.');
  const whole = rawWhole.replace(/^0+(?=[0-9])/, '');
  if (whole.length > 4 || Number(whole) > 24) return none('range');

  // Exakt med BigInt: minuter = timmar * 60, avrundat bort från noll vid halva.
  const scale = 10n ** BigInt(fraction.length);
  const scaled = BigInt(whole + fraction) * 60n;
  const minutes = Number((2n * scaled + scale) / (2n * scale));
  if (minutes < 1 || minutes > MAX_MINUTES) return none('range');
  return { status: 'ok', minutes };
}

export function parseHours(text) {
  const { status, minutes } = checkHours(text);
  return status === 'ok' ? minutes : null;
}

export function hoursError(status) {
  if (status === 'ok') return null;
  return status === 'range' ? HOURS_OUT_OF_RANGE : HOURS_FORMAT_HINT;
}

export function formatHours(minutes) {
  const hundredths = divRound(Math.abs(minutes) * 100, 60);
  const whole = Math.floor(hundredths / 100);
  const fraction = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '');
  const sign = minutes < 0 && hundredths !== 0 ? '-' : '';
  return `${sign}${whole}${fraction ? ',' + fraction : ''} h`;
}

// ---- Kronor ----

export function parseKronor(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim();
  if (s.length > MAX_INPUT_LENGTH) return null;
  if (/kr$/i.test(s)) s = s.slice(0, -2);
  s = s.replace(/[   ]/g, '');
  if (!KRONOR_PATTERN.test(s)) return null;

  const [whole, fraction = ''] = s.replace(',', '.').split('.');
  const kronor = whole.replace(/^0+(?=[0-9])/, '');
  if (kronor.length > 9) return null;
  const ore = Number(kronor) * 100 + Number(fraction.padEnd(2, '0'));
  return ore > MAX_ORE ? null : ore;
}

export function formatKronor(ore) {
  if (!Number.isSafeInteger(ore)) throw new RangeError('formatKronor kräver ett säkert heltal');
  const abs = Math.abs(ore);
  const kronor = String(Math.floor(abs / 100)).replace(/\B(?=([0-9]{3})+$)/g, ' ');
  const sign = ore < 0 ? '-' : '';
  return `${sign}${kronor},${String(abs % 100).padStart(2, '0')} kr`;
}

// ---- Datum ----

export const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni',
  'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const WEEKDAYS = ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör'];

const pad = (n, width) => String(n).padStart(width, '0');
const toIso = (y, m, d) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

function splitIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m, d];
}

function utcDate(y, m, d) {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return date;
}

export function parseIsoDate(text) {
  if (typeof text !== 'string') return null;
  const match = ISO_PATTERN.exec(text.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return toIso(y, m, d);
}

export function monthName(m) {
  return MONTHS[m - 1];
}

export function parseMonthName(text) {
  if (typeof text !== 'string') return null;
  const index = MONTHS.indexOf(text.trim().toLowerCase());
  return index < 0 ? null : index + 1;
}

export function dayOfWeek(iso) {
  return utcDate(...splitIso(iso)).getUTCDay();
}

export function weekdayShort(iso) {
  return WEEKDAYS[dayOfWeek(iso)];
}

export function todayIso(now = new Date()) {
  return toIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export const MAX_SERIAL_DATE = 2958465; // 9999-12-31

/** Serienummer från ett kalkylark (dag 1 = 1899-12-31) till ÅÅÅÅ-MM-DD, eller null utanför 1 till MAX_SERIAL_DATE. */
export function serialDateToIso(n) {
  const serial = Math.floor(n);
  if (!Number.isFinite(serial) || serial < 1 || serial > MAX_SERIAL_DATE) return null;
  return addDays('1899-12-30', serial);
}

export function addDays(iso, n) {
  const [y, m, d] = splitIso(iso);
  const date = utcDate(y, m, d + n);
  return toIso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function addMonths(iso, n) {
  const [y, m, d] = splitIso(iso);
  const index = y * 12 + (m - 1) + n;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return toIso(year, month, Math.min(d, daysInMonth(year, month)));
}

export function lastDayOfMonth(year, month) {
  return toIso(year, month, daysInMonth(year, month));
}
