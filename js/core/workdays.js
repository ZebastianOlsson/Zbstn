import { addDays, dayOfWeek } from './format.js';

export const MINUTES_PER_WORKDAY = 480; // 8 timmar

const pad = (n) => String(n).padStart(2, '0');
const pad4 = (n) => String(n).padStart(4, '0');

/**
 * Påskdagen enligt den gregorianska påskregeln.
 * @param {number} year
 * @returns {string} 'ÅÅÅÅ-MM-DD'
 */
export function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${pad4(year)}-${pad(month)}-${pad(day)}`;
}

// Första dagen från och med `start` (högst sex dagar framåt) som är en given veckodag (0 = söndag).
function firstWeekdayFrom(start, weekday) {
  let iso = start;
  while (dayOfWeek(iso) !== weekday) iso = addDays(iso, 1);
  return iso;
}

/**
 * Svenska helgdagar och klämdagar som räknas som lediga, förutom helger.
 * @param {number} year
 * @returns {Set<string>}
 */
export function daysOff(year) {
  const y = pad4(year);
  const easter = easterSunday(year);
  const midsummerEve = firstWeekdayFrom(`${y}-06-19`, 5);
  const allSaints = firstWeekdayFrom(`${y}-10-31`, 6);
  return new Set([
    `${y}-01-01`,
    `${y}-01-06`,
    addDays(easter, -2),
    easter,
    addDays(easter, 1),
    `${y}-05-01`,
    addDays(easter, 39),
    `${y}-06-06`,
    midsummerEve,
    addDays(midsummerEve, 1),
    allSaints,
    `${y}-12-24`,
    `${y}-12-25`,
    `${y}-12-26`,
    `${y}-12-31`,
  ]);
}

/**
 * Antal dagar måndag–fredag från och med `from` till och med `to` som inte är lediga.
 * @param {string} from 'ÅÅÅÅ-MM-DD'
 * @param {string} to 'ÅÅÅÅ-MM-DD'
 * @returns {number} 0 när from > to
 */
export function workdays(from, to) {
  const cache = new Map();
  const offFor = (year) => {
    if (!cache.has(year)) cache.set(year, daysOff(year));
    return cache.get(year);
  };
  let count = 0;
  for (let iso = from; iso <= to; iso = addDays(iso, 1)) {
    const weekday = dayOfWeek(iso);
    if (weekday === 0 || weekday === 6) continue;
    if (offFor(Number(iso.slice(0, 4))).has(iso)) continue;
    count += 1;
  }
  return count;
}
