// Beräkningar för Översikt. Rena funktioner: inget DOM och ingen fetch.
import { divRound } from './math.js';
import { lineAmount, displayStatus, previousMonth } from './invoice.js';
import { addDays } from './format.js';
import { compareWeek, weekKey, weekMonday } from './weeks.js';

/**
 * @typedef {object} DashEntry
 * @property {string} date          ÅÅÅÅ-MM-DD
 * @property {number} minutes
 * @property {number} projectId
 * @property {number} customerId
 * @property {string} customerName
 * @property {number} rateOre        projektets pris, annars kundens
 * @property {'unbilled'|'draft'|'billed'} state
 */

/**
 * En rad ur invoice_list med id, customer_id, customer_name, status, is_credit_note, is_credited,
 * original_paid, due_date, paid_date, refunded_date och total_ore.
 * @typedef {object} DashInvoice
 */

export function entryState(invoiceId, invoiceStatus) {
  if (invoiceId === null || invoiceId === undefined) return 'unbilled';
  return invoiceStatus === 'draft' ? 'draft' : 'billed';
}

/**
 * Räknas fakturan in i Betalt i år för year (text, ÅÅÅÅ)? En faktura räknas på paid_date, vad den än visas som
 * i dag (en betald faktura som sedan krediterats räknas kvar), och en kreditfaktura på refunded_date. Samma urval
 * ger raderna på Fakturor med betald=ÅÅÅÅ, så att kortet och listan aldrig kan skilja sig åt.
 */
export function countsAsPaidIn(inv, year) {
  const date = inv.is_credit_note ? inv.refunded_date : inv.paid_date;
  return Boolean(date?.startsWith(year));
}

const sumMinutes = (entries) => entries.reduce((sum, e) => sum + e.minutes, 0);
const monthOf = (iso) => iso.slice(0, 7);
const byName = (a, b) => a.customerName.localeCompare(b.customerName, 'sv') || a.customerId - b.customerId;

function weekMinutesOf(entries, monday) {
  const key = weekKey(monday);
  return sumMinutes(entries.filter((e) => compareWeek(weekKey(e.date), key) === 0));
}

const isUnpaid = (inv, today) => {
  const status = displayStatus(inv, today);
  return status === 'issued' || status === 'overdue';
};

/**
 * Ofakturerad tid per kund, månad och projekt med pris, som previewTotals i en månadsfaktura.
 * @param {DashEntry[]} entries
 * @returns {{ customerId: number, customerName: string, month: string, minutes: number, amountOre: number }[]}
 */
export function toInvoice(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (e.state !== 'unbilled') continue;
    const id = `${e.customerId}|${monthOf(e.date)}`;
    if (!groups.has(id)) {
      groups.set(id, { customerId: e.customerId, customerName: e.customerName, month: monthOf(e.date), lines: new Map() });
    }
    const lines = groups.get(id).lines;
    const lineKey = `${e.projectId}:${e.rateOre}`;
    const line = lines.get(lineKey) ?? { minutes: 0, rateOre: e.rateOre };
    line.minutes += e.minutes;
    lines.set(lineKey, line);
  }
  return [...groups.values()]
    .map(({ lines, ...group }) => {
      const parts = [...lines.values()];
      return {
        ...group,
        minutes: parts.reduce((sum, l) => sum + l.minutes, 0),
        amountOre: parts.reduce((sum, l) => sum + lineAmount(l.minutes, l.rateOre), 0),
      };
    })
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0) || byName(a, b));
}

/**
 * @param {DashEntry[]} entries
 * @param {DashInvoice[]} invoices
 * @param {string} today
 */
export function dashboardCards(entries, invoices, today) {
  const monday = weekMonday(weekKey(today));
  const month = monthOf(today);
  const prevMonth = monthOf(previousMonth(today).from);
  const year = today.slice(0, 4);

  const inMonth = entries.filter((e) => monthOf(e.date) === month);
  const workedDays = new Set(inMonth.map((e) => e.date)).size;
  const monthMinutes = sumMinutes(inMonth);

  const unbilled = entries.filter((e) => e.state === 'unbilled');
  const unpaid = invoices.filter((inv) => isUnpaid(inv, today));

  const paidThisYearOre = invoices
    .filter((inv) => countsAsPaidIn(inv, year))
    .reduce((sum, inv) => sum + inv.total_ore, 0);

  return {
    weekMinutes: weekMinutesOf(entries, monday),
    prevWeekMinutes: weekMinutesOf(entries, addDays(monday, -7)),
    monthMinutes,
    prevMonthMinutes: sumMinutes(entries.filter((e) => monthOf(e.date) === prevMonth)),
    unbilledMinutes: sumMinutes(unbilled),
    unbilledOre: toInvoice(entries).reduce((sum, row) => sum + row.amountOre, 0),
    draftMinutes: sumMinutes(entries.filter((e) => e.state === 'draft')),
    unpaidOre: unpaid.reduce((sum, inv) => sum + inv.total_ore, 0),
    unpaidCount: unpaid.length,
    overdueCount: unpaid.filter((inv) => displayStatus(inv, today) === 'overdue').length,
    paidThisYearOre,
    monthAverageMinutes: workedDays === 0 ? 0 : divRound(monthMinutes, workedDays),
    monthWorkedDays: workedDays,
  };
}

/**
 * De senaste veckorna, äldst först, med nollor för veckor utan tid.
 * @returns {{ week: {year: number, week: number}, monday: string, month: string, minutes: number }[]}
 */
export function weeklyHours(entries, today, count = 26) {
  const minutesByMonday = new Map();
  for (const e of entries) {
    const monday = weekMonday(weekKey(e.date));
    minutesByMonday.set(monday, (minutesByMonday.get(monday) ?? 0) + e.minutes);
  }
  const lastMonday = weekMonday(weekKey(today));
  const weeks = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const monday = addDays(lastMonday, -7 * i);
    weeks.push({
      week: weekKey(monday),
      monday,
      month: monthOf(addDays(monday, 3)), // torsdagen avgör
      minutes: minutesByMonday.get(monday) ?? 0,
    });
  }
  return weeks;
}

/** Januari till och med innevarande månad. @returns {{ month: string, billedMinutes: number, notBilledMinutes: number }[]} */
export function monthlyHours(entries, today) {
  const year = today.slice(0, 4);
  const last = Number(today.slice(5, 7));
  const months = [];
  for (let m = 1; m <= last; m += 1) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const inMonth = entries.filter((e) => monthOf(e.date) === month);
    months.push({
      month,
      billedMinutes: sumMinutes(inMonth.filter((e) => e.state === 'billed')),
      notBilledMinutes: sumMinutes(inMonth.filter((e) => e.state !== 'billed')),
    });
  }
  return months;
}

/** Bara kunder med något värde skilt från noll, sorterade på namn. */
export function perCustomer(entries, invoices, today) {
  const month = monthOf(today);
  const year = today.slice(0, 4);
  const customers = new Map();
  const get = (customerId, customerName) => {
    if (!customers.has(customerId)) {
      customers.set(customerId, { customerId, customerName, monthMinutes: 0, yearMinutes: 0, unbilledOre: 0, unpaidOre: 0 });
    }
    return customers.get(customerId);
  };

  for (const e of entries) {
    const row = get(e.customerId, e.customerName);
    if (e.date.startsWith(year)) row.yearMinutes += e.minutes;
    if (monthOf(e.date) === month) row.monthMinutes += e.minutes;
  }
  for (const row of toInvoice(entries)) get(row.customerId, row.customerName).unbilledOre += row.amountOre;
  for (const inv of invoices) {
    if (isUnpaid(inv, today)) get(inv.customer_id, inv.customer_name).unpaidOre += inv.total_ore;
  }

  return [...customers.values()]
    .filter((r) => r.monthMinutes !== 0 || r.yearMinutes !== 0 || r.unbilledOre !== 0 || r.unpaidOre !== 0)
    .sort(byName);
}
