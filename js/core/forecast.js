// Prognos, mål och beläggning för året. Rena funktioner: inget DOM och ingen fetch.
import { dateInPeriod, fiscalYearOf, wholeMonths } from './fiscalYear.js';
import { readTable } from './sheetTable.js';
import { kronorToOre } from './expenses.js';
import { resultForYear } from './result.js';
import { toInvoice, weeklyHours } from './dashboard.js';
import { CORPORATE_TAX_PERMILLE } from './companyMoney.js';
import { workdays, MINUTES_PER_WORKDAY } from './workdays.js';
import { addDays } from './format.js';
import { weekSunday } from './weeks.js';
import { divRound } from './math.js';

export const GOALS_HEADERS = ['År'];

const MSG = {
  year: 'År ska vara fyra siffror.',
  revenue: 'Intäktsmål ska vara ett belopp större än 0.',
  hours: 'Timmar per vecka ska vara ett tal större än 0 och högst 80.',
  daysOff: 'Lediga dagar kvar ska vara ett heltal från 0 till 260.',
  prelim: 'Preliminärskatt per månad ska vara ett belopp, 0 eller mer.',
};

function parseYear(cell) {
  const text = typeof cell === 'number' ? String(cell) : typeof cell === 'string' ? cell.trim() : '';
  return /^[0-9]{4}$/.test(text) ? Number(text) : null;
}

// Timmar per vecka som minuter (tid, inte pengar: hela minuter), eller null.
function parseWeekMinutes(cell) {
  let hours = null;
  if (typeof cell === 'number') hours = cell;
  else if (typeof cell === 'string' && /^[0-9]+([.,][0-9]+)?$/.test(cell.trim())) hours = Number(cell.trim().replace(',', '.'));
  if (hours === null || !Number.isFinite(hours) || hours <= 0 || hours > 80) return null;
  return Math.round(hours * 60);
}

function parseDaysOff(cell) {
  let days = null;
  if (typeof cell === 'number') days = cell;
  else if (typeof cell === 'string' && /^[0-9]+$/.test(cell.trim())) days = Number(cell.trim());
  return Number.isInteger(days) && days >= 0 && days <= 260 ? days : null;
}

export function parseGoalsSheet(values) {
  const { missingHeaders, lines } = readTable(values, GOALS_HEADERS);
  const rows = [];
  const problems = [];
  for (const line of lines) {
    const fail = (message) => problems.push({ row: line.row, message });
    const year = parseYear(line.cell('År'));
    if (year === null) { fail(MSG.year); continue; }
    const field = (name, parse, message) => {
      if (line.isEmpty(name)) return null;
      const value = parse(line.cell(name));
      if (value === null) fail(message);
      return value;
    };
    const revenueOre = field('Intäktsmål', (c) => {
      const ore = kronorToOre(c);
      return ore !== null && ore > 0 ? ore : null;
    }, MSG.revenue);
    const weekMinutes = field('Timmar per vecka', parseWeekMinutes, MSG.hours);
    const daysOffLeft = field('Lediga dagar kvar', parseDaysOff, MSG.daysOff);
    const prelimMonthOre = field('Preliminärskatt per månad', (c) => {
      const ore = kronorToOre(c);
      return ore !== null && ore >= 0 ? ore : null;
    }, MSG.prelim);
    rows.push({ row: line.row, year, revenueOre, weekMinutes, daysOffLeft, prelimMonthOre });
  }
  return { missingHeaders, rows, problems };
}

/** Den sista raden med året, annars null. */
export function goalForYear(rows, year) {
  let found = null;
  for (const row of rows) if (row.year === year) found = row;
  return found;
}

const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0);

// De fyra hela veckorna före innevarande vecka: alla minuter (för beläggningen).
const recentWeeksMinutes = (entries, today) => sum(weeklyHours(entries, today, 5).slice(0, 4), (w) => w.minutes);

// Prissatta minuter per arbetsdag de fyra hela veckorna före innevarande vecka.
function recentMinutesPerDay(entries, today) {
  const weeks = weeklyHours(entries, today, 5).slice(0, 4);
  const from = weeks[0].monday;
  const to = weekSunday(weeks[3].week);
  const pricedMinutes = sum(
    entries.filter((e) => e.rateOre !== null && e.rateOre !== undefined && e.date >= from && e.date <= to),
    (e) => e.minutes,
  );
  const days = workdays(from, to);
  return days === 0 ? 0 : divRound(pricedMinutes, days);
}

/** fiscalYear är räkenskapsåret som today ligger i. Utan det gäller kalenderåret. */
export function yearForecast({ entries, invoices, expenseRows, goal, today, fiscalYear = fiscalYearOf(null, today) }) {
  const year = fiscalYear.endYear;
  const yearEntries = entries.filter((e) => dateInPeriod(e.date, fiscalYear) && e.date <= today);

  const valueOf = (list) => sum(toInvoice(list.map((e) => ({ ...e, state: 'unbilled', rateOre: e.rateOre ?? 0 }))), (row) => row.amountOre);
  const workedOre = valueOf(yearEntries);
  const notInvoicedOre = valueOf(yearEntries.filter((e) => e.state === 'unbilled' || e.state === 'draft'));

  const priced = yearEntries.filter((e) => e.rateOre !== null && e.rateOre !== undefined);
  const pricedMinutes = sum(priced, (e) => e.minutes);
  const rateOre = pricedMinutes > 0 ? divRound(sum(priced, (e) => e.minutes * e.rateOre), pricedMinutes) : null;

  const hasGoalHours = goal?.weekMinutes !== null && goal?.weekMinutes !== undefined;
  const minutesPerDay = hasGoalHours ? divRound(goal.weekMinutes, 5) : recentMinutesPerDay(entries, today);
  const days = Math.max(0, workdays(addDays(today, 1), fiscalYear.to) - (goal?.daysOffLeft ?? 0));
  const reason = rateOre === null ? 'no_rate' : minutesPerDay === 0 ? 'no_hours' : 'ok';
  const restOre = reason === 'ok' ? divRound(days * minutesPerDay * rateOre, 60) : 0;

  const { costOre } = resultForYear(invoices, expenseRows, fiscalYear);
  const revenueOre = workedOre + restOre;
  const resultOre = revenueOre - costOre;
  const taxOre = divRound(Math.max(0, resultOre) * CORPORATE_TAX_PERMILLE, 1000);

  const goalRevenueOre = goal?.revenueOre ?? null;
  const prelimMonths = wholeMonths(fiscalYear);
  const prelimYearOre = goal?.prelimMonthOre === null || goal?.prelimMonthOre === undefined ? null : prelimMonths * goal.prelimMonthOre;
  return {
    year,
    workedOre,
    notInvoicedOre,
    rest: { days, minutesPerDay, hoursFrom: hasGoalHours ? 'goal' : 'recent', rateOre, ore: restOre, reason },
    revenueOre,
    goalRevenueOre,
    goalPercent: goalRevenueOre === null ? null : divRound(revenueOre * 100, goalRevenueOre),
    costOre,
    resultOre,
    taxOre,
    prelimMonths,
    prelimYearOre,
    prelimDiffOre: prelimYearOre === null ? null : taxOre - prelimYearOre,
  };
}

export function occupancy({ entries, today, goal, fiscalYear = fiscalYearOf(null, today) }) {
  const soFar = entries.filter((e) => dateInPeriod(e.date, fiscalYear) && e.date <= today);
  const start = soFar.length === 0 ? null : soFar.reduce((min, e) => (e.date < min ? e.date : min), soFar[0].date);
  const workedMinutes = sum(soFar, (e) => e.minutes);
  const possibleMinutes = start === null ? 0 : workdays(start, today) * MINUTES_PER_WORKDAY;
  return {
    start,
    workedMinutes,
    possibleMinutes,
    percent: possibleMinutes === 0 ? null : divRound(workedMinutes * 100, possibleMinutes),
    recentWeekMinutes: divRound(recentWeeksMinutes(entries, today), 4),
    goalWeekMinutes: goal?.weekMinutes ?? null,
  };
}
