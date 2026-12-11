// Uppdrag: rader i fliken Uppdrag och en översikt med status, dagar kvar och timmar från tidposterna.
import { readTable, parseSheetDate } from './sheetTable.js';
import { parseLink, daysBetween } from './companyCalendar.js';
import { addDays } from './format.js';

export const ASSIGNMENT_HEADERS = ['Kund', 'Slut'];
export const DEFAULT_REMIND_DAYS = 60;

const MSG = {
  customer: 'Kund saknas.',
  start: 'Start är inte ett datum.',
  end: 'Slut är inte ett datum.',
  order: 'Start ligger efter Slut.',
  remind: 'Påminn dagar innan ska vara ett heltal från 0 till 365.',
};

const text = (cell) => (typeof cell === 'string' ? cell.trim() : '');
const isBlank = (cell) => cell === undefined || cell === null || (typeof cell === 'string' && cell.trim() === '');
const nameKey = (name) => String(name).normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

// Ett årtal som 2027 lagras som serienummer och blir ett datum år 1905: tal före år 2000 räknas som fel.
const MIN_DATE = '2000-01-01';
const parseAssignmentDate = (cell) => {
  const date = parseSheetDate(cell);
  return typeof cell === 'number' && date !== null && date < MIN_DATE ? null : date;
};

// Tal eller text med bara siffror, 0-365. Tomt ger standardvärdet, allt annat null.
function parseRemindDays(cell) {
  if (isBlank(cell)) return DEFAULT_REMIND_DAYS;
  let n = null;
  if (typeof cell === 'number') n = cell;
  else if (typeof cell === 'string' && /^\d+$/.test(cell.trim())) n = Number(cell.trim());
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : null;
}

export function parseAssignmentsSheet(values) {
  const { missingHeaders, lines } = readTable(values, ASSIGNMENT_HEADERS);
  const rows = [];
  const problems = [];
  for (const line of lines) {
    const fail = (message) => problems.push({ row: line.row, message });
    const customer = text(line.cell('Kund'));
    if (customer === '') { fail(MSG.customer); continue; }
    const startCell = line.cell('Start');
    const endCell = line.cell('Slut');
    const start = isBlank(startCell) ? null : parseAssignmentDate(startCell);
    if (!isBlank(startCell) && start === null) { fail(MSG.start); continue; }
    const end = isBlank(endCell) ? null : parseAssignmentDate(endCell);
    if (!isBlank(endCell) && end === null) { fail(MSG.end); continue; }
    if (start !== null && end !== null && start > end) { fail(MSG.order); continue; }
    const remindDays = parseRemindDays(line.cell('Påminn dagar innan'));
    if (remindDays === null) { fail(MSG.remind); continue; }
    // Valfria kolumner kan saknas helt: cell() ger då undefined.
    rows.push({
      row: line.row,
      customer,
      what: text(line.cell('Uppdrag')),
      start,
      end,
      remindDays,
      link: parseLink(line.cell('Avtal')),
      note: text(line.cell('Anteckning')),
    });
  }
  return { missingHeaders, rows, problems };
}

const RANK = { ending: 0, active: 1, upcoming: 2 };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function assignmentOverview(rows, entries, today) {
  const names = new Set();
  const byName = new Map();
  for (const e of entries) {
    const key = nameKey(e.customerName);
    names.add(key);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(e);
  }
  let endedCount = 0;
  const items = [];
  for (const r of rows) {
    if (r.end !== null && r.end < today) { endedCount += 1; continue; }
    const key = nameKey(r.customer);
    const last = r.end === null || r.end > today ? today : r.end;
    const minutes = (byName.get(key) ?? [])
      .filter((e) => (r.start === null || e.date >= r.start) && e.date <= last)
      .reduce((sum, e) => sum + e.minutes, 0);
    let status = 'active';
    if (r.start !== null && r.start > today) status = 'upcoming';
    else if (r.end !== null && r.end <= addDays(today, r.remindDays)) status = 'ending';
    items.push({
      ...r,
      status,
      daysLeft: r.end === null ? null : daysBetween(today, r.end),
      minutes,
      hasCustomer: names.has(key),
    });
  }
  const order = (a, b) => {
    if (a.status !== b.status) return RANK[a.status] - RANK[b.status];
    if (a.status === 'upcoming') return cmp(a.start, b.start) || a.row - b.row;
    // tills vidare (end null) sist bland active
    if (a.end === null || b.end === null) return (a.end === null) - (b.end === null) || a.row - b.row;
    return cmp(a.end, b.end) || a.row - b.row;
  };
  items.sort(order);
  return { items, endedCount };
}
