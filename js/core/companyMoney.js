// Pengar i bolaget: saldot minus moms och bolagsskatt som ännu inte är betalda. Allt i öre.
import { kronorToOre } from './expenses.js';
import { readTable, parseSheetDate } from './sheetTable.js';
import { vatReport } from './vat.js';
import { resultForYear } from './result.js';
import { divRound } from './math.js';

export const CORPORATE_TAX_PERMILLE = 206; // 20,6 % bolagsskatt
export const BALANCE_HEADERS = ['Datum', 'Saldo'];
export const TAX_HEADERS = ['Datum', 'Belopp', 'Avser', 'År'];

const STALE_DAYS = 31;
const KINDS = new Map([['moms', 'moms'], ['preliminärskatt', 'preliminarskatt'], ['bolagsskatt', 'bolagsskatt']]);

const MSG = {
  date: 'Datum saknas eller är ogiltigt.',
  balance: 'Saldo saknas eller är inte ett tal.',
  amount: 'Belopp saknas, är inte ett tal eller är 0.',
  kind: 'Avser ska vara Moms, Preliminärskatt eller Bolagsskatt.',
  year: 'År ska vara fyra siffror.',
  future: 'Datumet ligger efter idag.',
};

export function parseBalanceSheet(values, today) {
  const { missingHeaders, lines } = readTable(values, BALANCE_HEADERS);
  const rows = [];
  const problems = [];
  for (const line of lines) {
    const date = parseSheetDate(line.cell('Datum'));
    if (date === null) { problems.push({ row: line.row, message: MSG.date }); continue; }
    const ore = kronorToOre(line.cell('Saldo'));
    if (ore === null) { problems.push({ row: line.row, message: MSG.balance }); continue; }
    if (date > today) { problems.push({ row: line.row, message: MSG.future }); continue; }
    rows.push({ row: line.row, date, ore });
  }
  return { missingHeaders, rows, problems };
}

function parseYear(cell) {
  const text = typeof cell === 'number' ? String(cell) : typeof cell === 'string' ? cell.trim() : '';
  return /^[0-9]{4}$/.test(text) ? Number(text) : null;
}

export function parseTaxSheet(values) {
  const { missingHeaders, lines } = readTable(values, TAX_HEADERS);
  const rows = [];
  const problems = [];
  for (const line of lines) {
    const fail = (message) => problems.push({ row: line.row, message });
    const date = parseSheetDate(line.cell('Datum'));
    if (date === null) { fail(MSG.date); continue; }
    const ore = kronorToOre(line.cell('Belopp'));
    if (ore === null || ore === 0) { fail(MSG.amount); continue; }
    const avser = line.cell('Avser');
    const kind = typeof avser === 'string' ? KINDS.get(avser.trim().normalize('NFC').toLowerCase()) : undefined;
    if (kind === undefined) { fail(MSG.kind); continue; }
    const year = parseYear(line.cell('År'));
    if (year === null) { fail(MSG.year); continue; }
    rows.push({ row: line.row, date, ore, kind, year });
  }
  return { missingHeaders, rows, problems };
}

// Hela dagar från a till b (båda ÅÅÅÅ-MM-DD).
function daysBetween(a, b) {
  const ms = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((ms(b) - ms(a)) / 86400000);
}

const sumOre = (items) => items.reduce((total, item) => total + item.ore, 0);

export function companyMoney({ invoices, expenseRows, balances, taxPayments, today }) {
  const currentYear = Number(today.slice(0, 4));

  // Senaste saldot som inte ligger efter idag; vid lika datum gäller raden längst ned.
  let latest = null;
  for (const b of balances) {
    if (b.date <= today && (latest === null || b.date >= latest.date)) latest = b;
  }
  const balance = latest === null ? null : { date: latest.date, ore: latest.ore };
  const stale = balance !== null && daysBetween(balance.date, today) > STALE_DAYS;

  const years = [currentYear];
  for (const inv of invoices) {
    if (typeof inv.invoice_date === 'string') years.push(Number(inv.invoice_date.slice(0, 4)));
  }
  for (const row of expenseRows) {
    if (typeof row.date === 'string') years.push(Number(row.date.slice(0, 4)));
  }
  for (const pay of taxPayments) years.push(pay.year);
  const firstYear = Math.min(...years.filter(Number.isFinite));

  // Saldot är en ögonblicksbild: bara betalningar till och med saldots datum räknas som betalda.
  const counted = (p) => balance === null || p.date <= balance.date;
  const paymentsAfterBalance = balance !== null && taxPayments.some((p) => p.date > balance.date);

  const vat = [];
  for (let year = firstYear; year <= currentYear; year += 1) {
    const owedOre = vatReport(invoices, expenseRows, String(year)).box49;
    if (owedOre <= 0) continue;
    const paidOre = sumOre(taxPayments.filter((p) => counted(p) && p.kind === 'moms' && p.year === year));
    const remainingOre = owedOre - paidOre;
    if (remainingOre > 0) vat.push({ year, owedOre, paidOre, remainingOre });
  }

  const tax = [];
  for (let year = currentYear - 1; year <= currentYear; year += 1) {
    const { resultOre } = resultForYear(invoices, expenseRows, String(year));
    const estimatedOre = divRound(Math.max(0, resultOre) * CORPORATE_TAX_PERMILLE, 1000);
    const paidOre = sumOre(taxPayments.filter((p) => counted(p) && p.kind !== 'moms' && p.year === year));
    const remainingOre = Math.max(0, estimatedOre - paidOre);
    if (remainingOre > 0) tax.push({ year, resultOre, estimatedOre, paidOre, remainingOre });
  }

  const freeOre = balance === null
    ? null
    : balance.ore - vat.reduce((t, v) => t + v.remainingOre, 0) - tax.reduce((t, v) => t + v.remainingOre, 0);
  return { balance, stale, paymentsAfterBalance, vat, tax, freeOre };
}
