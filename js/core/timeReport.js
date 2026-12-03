import { divRound } from './math.js';
import { formatHours, lastDayOfMonth } from './format.js';
import { compareWeek, weekKey, weekMonday, weekSunday } from './weeks.js';

/**
 * @typedef {object} TimeRow
 * @property {number} id
 * @property {string} date            ISO-datum, ÅÅÅÅ-MM-DD
 * @property {number} minutes
 * @property {string} notes
 * @property {number} projectId
 * @property {string} projectName
 * @property {number} customerId
 * @property {string} customerName
 * @property {number|null} invoiceId
 * @property {string|null} invoiceStatus
 * @property {string|null} invoiceNumber
 */

/**
 * @typedef {object} DayGroup
 * @property {string} date
 * @property {number} minutes
 * @property {TimeRow[]} entries      högst id först
 */

/**
 * @typedef {object} WeekGroup
 * @property {{year: number, week: number}} week
 * @property {number} monthMinutes
 * @property {number|null} fullWeekMinutes
 * @property {DayGroup[]} days        nyaste dag först
 */

const sumMinutes = (rows) => rows.reduce((sum, r) => sum + r.minutes, 0);
const monthPrefix = (year, month) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;

/** @param {TimeRow[]} rows */
export function summarize(rows) {
  const totalMinutes = sumMinutes(rows);
  const workedDays = new Set(rows.map((r) => r.date)).size;
  const averageMinutes = workedDays === 0 ? 0 : divRound(totalMinutes, workedDays);
  return { totalMinutes, workedDays, averageMinutes };
}

// Måndagen i månadens första vecka till söndagen i den sista.
export function fetchRange(year, month) {
  const first = `${monthPrefix(year, month)}-01`;
  return { from: weekMonday(weekKey(first)), to: weekSunday(weekKey(lastDayOfMonth(year, month))) };
}

/**
 * @param {TimeRow[]} rows hämtade över hela fetchRange
 * @returns {WeekGroup[]}
 */
export function groupMonth(rows, year, month) {
  const prefix = monthPrefix(year, month);
  const byWeek = new Map();
  for (const row of rows) {
    if (!row.date.startsWith(prefix)) continue;
    const key = weekKey(row.date);
    const id = `${key.year}-${key.week}`;
    if (!byWeek.has(id)) byWeek.set(id, { key, rows: [] });
    byWeek.get(id).rows.push(row);
  }

  return [...byWeek.values()]
    .sort((a, b) => compareWeek(b.key, a.key))
    .map(({ key, rows: weekRows }) => {
      const monday = weekMonday(key);
      const sunday = weekSunday(key);
      const monthMinutes = sumMinutes(weekRows);
      const crosses = !monday.startsWith(prefix) || !sunday.startsWith(prefix);
      const full = crosses ? sumMinutes(rows.filter((r) => r.date >= monday && r.date <= sunday)) : null;

      const byDate = new Map();
      for (const row of weekRows) {
        if (!byDate.has(row.date)) byDate.set(row.date, []);
        byDate.get(row.date).push(row);
      }
      const days = [...byDate.entries()]
        .sort(([a], [b]) => (a < b ? 1 : -1))
        .map(([date, entries]) => ({
          date,
          minutes: sumMinutes(entries),
          entries: entries.sort((a, b) => b.id - a.id),
        }));

      return { week: key, monthMinutes, fullWeekMinutes: full === monthMinutes ? null : full, days };
    });
}

// "148 h · 21 dagar · snitt 7 h/dag"
export function summaryText({ totalMinutes, workedDays, averageMinutes }) {
  const days = workedDays === 1 ? '1 dag' : `${workedDays} dagar`;
  return `${formatHours(totalMinutes)} · ${days} · snitt ${formatHours(averageMinutes)}/dag`;
}
