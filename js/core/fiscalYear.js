// Räkenskapsår. Det första årets start och slut är en inställning; därefter är varje år tolv månader. Utan inställning
// gäller kalenderår. Rena funktioner utan beroenden till webbläsaren.
import { addDays, addMonths, lastDayOfMonth, parseIsoDate } from './format.js';

const MAX_MONTHS = 18; // ett första räkenskapsår får vara högst så här långt
const BEGINNING = '0001-01-01';

export const FISCAL_ERRORS = {
  both: 'Fyll i både start och slut, eller lämna båda tomma för kalenderår.',
  order: 'Slutet måste ligga efter starten.',
  monthEnd: 'Räkenskapsåret måste sluta den sista dagen i en månad.',
  long: 'Det första räkenskapsåret får vara högst 18 månader.',
};

/**
 * @typedef {object} FiscalYear
 * @property {string} from     första datumet som räknas. För det första räkenskapsåret räknas allt som är äldre in.
 * @property {string} to       sista dagen
 * @property {string} start    första dagen, som den visas
 * @property {number} endYear  kalenderåret som räkenskapsåret slutar i. Nyckeln i adresser och i flikarna Mål och Skatt.
 * @property {boolean} first   bolagets första räkenskapsår
 * @property {boolean} calendar samma som ett kalenderår
 * @property {string} label    '2026' för ett kalenderår, annars '2026-11-10 – 2027-02-28'
 */

/** Kontrollerar två datum (ÅÅÅÅ-MM-DD eller null). Svarar med felet, eller null när de är giltiga. */
export function fiscalYearError(start, end) {
  if (start === null && end === null) return null;
  if (parseIsoDate(start) === null || parseIsoDate(end) === null) return FISCAL_ERRORS.both;
  if (end <= start) return FISCAL_ERRORS.order;
  if (!addDays(end, 1).endsWith('-01')) return FISCAL_ERRORS.monthEnd;
  if (end >= addMonths(start, MAX_MONTHS)) return FISCAL_ERRORS.long;
  return null;
}

function fiscalYear(start, end, first) {
  const year = end.slice(0, 4);
  const calendar = start === `${year}-01-01` && end === `${year}-12-31`;
  return {
    from: first ? BEGINNING : start, to: end, start, endYear: Number(year), first, calendar,
    label: calendar ? year : `${start} – ${end}`,
  };
}

const calendarYear = (year) => fiscalYear(`${year}-01-01`, `${year}-12-31`, false);

function following(year) {
  const start = addDays(year.to, 1);
  const lastMonth = addMonths(start, 11);
  return fiscalYear(start, lastDayOfMonth(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7))), false);
}

/**
 * Räkenskapsåren från det första till och med det som until ligger i, äldst först. setting = { start, end } eller null.
 * Utan inställning: kalenderåren från since (ett år) till och med until.
 * @returns {FiscalYear[]}
 */
export function fiscalYearsUntil(setting, until, since = Number(until.slice(0, 4))) {
  if (setting === null) {
    const years = [];
    for (let y = since; y <= Number(until.slice(0, 4)); y += 1) years.push(calendarYear(String(y).padStart(4, '0')));
    return years;
  }
  const years = [fiscalYear(setting.start, setting.end, true)];
  while (years.at(-1).to < until) years.push(following(years.at(-1)));
  return years;
}

/** Räkenskapsåret som datumet ligger i. Ett datum före det första räkenskapsåret hör till det första. */
export const fiscalYearOf = (setting, date) => fiscalYearsUntil(setting, date).at(-1);

/** Ligger datumet (ÅÅÅÅ-MM-DD eller null) i perioden? period är 'ÅÅÅÅ', 'ÅÅÅÅ-MM' eller { from?, to } (t.ex. ett FiscalYear). */
export function dateInPeriod(date, period) {
  if (typeof date !== 'string') return false;
  if (typeof period === 'string') return date.startsWith(period);
  return date >= (period.from ?? BEGINNING) && date <= period.to;
}

/** Månaderna (ÅÅÅÅ-MM) från och med from till och med to. Båda är datum eller månader. */
export function monthsBetween(from, to) {
  const months = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) months.push(m);
  return months;
}

/**
 * Räkenskapsårets månader till och med until. Det första året börjar tidigare när det finns äldre datum (dates),
 * så att månadernas summa alltid är årets.
 */
export function fiscalMonths(year, dates, until = year.to) {
  const start = dates.reduce((min, d) => (dateInPeriod(d, year) && d < min ? d : min), year.start);
  return monthsBetween(start, until);
}

/** Antal hela kalendermånader i räkenskapsåret: 13 för 2026-11-10 – 2027-12-31. */
export function wholeMonths(year) {
  return monthsBetween(year.start, year.to).length - (year.start.endsWith('-01') ? 0 : 1);
}
