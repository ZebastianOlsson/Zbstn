// Fakturabelopp (heltal i öre), texter och status. Rena funktioner utan beroenden till webbläsaren.
import { divRound } from './math.js';
import { addDays, lastDayOfMonth, monthName, parseIsoDate } from './format.js';
import { dateInPeriod } from './fiscalYear.js';

export const VAT_RATE_PERCENT = 25;

// Heltalsaritmetik ger ibland -0; en nolla ska alltid vara +0.
const noNegativeZero = (n) => n + 0;

export function lineAmount(minutes, rateOre) {
  return noNegativeZero(divRound(minutes * rateOre, 60));
}

export function invoiceTotals(lineAmounts, vatPercent = VAT_RATE_PERCENT) {
  const exVat = lineAmounts.reduce((sum, a) => sum + a, 0);
  const vat = divRound(exVat * vatPercent, 100);
  const total = divRound(exVat + vat, 100) * 100;
  return {
    exVat: noNegativeZero(exVat),
    vat: noNegativeZero(vat),
    rounding: noNegativeZero(total - exVat - vat),
    total: noNegativeZero(total),
  };
}

function splitIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m, d];
}

export function periodText(from, to) {
  const [fy, fm, fd] = splitIso(from);
  const [ty, tm] = splitIso(to);
  if (fd === 1 && fy === ty && fm === tm && to === lastDayOfMonth(ty, tm)) {
    return `${monthName(fm)} ${fy}`;
  }
  return `${from} – ${to}`;
}

export function lineDescription(from, to, customer, project) {
  return `Konsulttjänster ${periodText(from, to)}, ${customer} – ${project}`;
}

function dayNumber(iso) {
  const [y, m, d] = splitIso(parseIsoDate(iso));
  return Date.UTC(y, m - 1, d) / 86400000;
}

export function paymentTermsText(invoiceDate, dueDate) {
  const days = dayNumber(dueDate) - dayNumber(invoiceDate);
  return days === 1 ? '1 dag' : `${days} dagar`;
}

export function previousMonth(today) {
  const [y, m] = splitIso(today);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  return { from: lastDayOfMonth(year, month).slice(0, 8) + '01', to: lastDayOfMonth(year, month) };
}

export function dueDate(invoiceDate, termsDays) {
  return addDays(invoiceDate, termsDays);
}

export const STATUS_LABEL = {
  draft: 'Utkast',
  issued: 'Utfärdad',
  overdue: 'Förfallen',
  paid: 'Betald',
  credited: 'Krediterad',
  credit_note: 'Kreditfaktura',
  refund_due: 'Att återbetala',
  refunded: 'Återbetald',
};

export function displayStatus(inv, today) {
  if (inv.is_credit_note && inv.original_paid) return inv.refunded_date ? 'refunded' : 'refund_due';
  if (inv.is_credit_note) return 'credit_note';
  if (inv.is_credited) return 'credited';
  if (inv.status === 'draft') return 'draft';
  if (inv.status === 'paid') return 'paid';
  if (inv.status === 'issued' && inv.due_date && today > inv.due_date) return 'overdue';
  return 'issued';
}

export function billingLabel(invoiceStatus) {
  if (invoiceStatus === null) return 'Ej fakturerad';
  if (invoiceStatus === 'draft') return 'Utkast';
  return 'Fakturerad';
}

// Intäkt = utfärdade och betalda fakturor samt kreditfakturor (negativa belopp) på fakturadatum.
// `period` är 'ÅÅÅÅ', 'ÅÅÅÅ-MM' eller { from?, to } (dateInPeriod). Utkast ingår aldrig.
export function countsAsRevenue(inv, period) {
  return inv.status !== 'draft' && dateInPeriod(inv.invoice_date, period);
}
