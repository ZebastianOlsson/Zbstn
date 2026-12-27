// Underlag till redovisningskonsulten för en vald period: fakturor, kostnader, moms och det som behöver kontrolleras, som
// CSV-filer och en sammanfattning. Siffrorna räknas av samma funktioner som Översikt och Moms. Pengar är heltal i öre.
import { countsAsRevenue, displayStatus, STATUS_LABEL } from './invoice.js';
import { byCategory, EXPENSE_FLAG, FLAG_TEXT, inPeriod, isCounted } from './expenses.js';
import { resultForYear } from './result.js';
import { vatBoxes, vatReport } from './vat.js';
import { formatKronor, parseIsoDate, todayIso } from './format.js';
import { pdfFileName } from './invoiceFile.js';

const MAX_NAMED_FILES = 5; // fler filer utan kostnad än så räknas bara
const NO_RECEIPT = [EXPENSE_FLAG.no_receipt, EXPENSE_FLAG.receipt_not_found];
const FOREIGN_TEXT = { eu: 'EU', non_eu: 'Utanför EU' };
const FOOTER = 'Räknat av appen från fakturorna och fliken Kostnader i kalkylarket. Det är ett underlag och ingen bokföring.';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** En egen period, i samma form som ett FiscalYear (fiscalYear.js). null när datumen är ogiltiga eller i fel ordning. */
export function customPeriod(from, to) {
  const [start, end] = [parseIsoDate(from), parseIsoDate(to)];
  if (start === null || end === null || end < start) return null;
  return { from: start, to: end, start, endYear: Number(end.slice(0, 4)), first: false, calendar: false, label: `${start} – ${end}` };
}

/**
 * Allt som hör till perioden.
 * @param {object} input invoices: rader ur invoice_list. rows och unmatchedReceipts: från loadExpenses (expenseData.js).
 *   period: ett FiscalYear eller customPeriod. today: ÅÅÅÅ-MM-DD.
 * costs är kostnaderna som räknas. excluded är raderna med fel: i perioden, och alla utan giltigt datum.
 */
export function buildHandover({ invoices: allInvoices, rows, unmatchedReceipts, period, today }) {
  const invoices = allInvoices.filter((inv) => countsAsRevenue(inv, period))
    .sort((a, b) => a.number - b.number);
  const costs = rows.filter((row) => isCounted(row) && inPeriod(row, { range: period }))
    .sort((a, b) => compare(a.date, b.date) || a.rowNumber - b.rowNumber);
  const excluded = rows.filter((row) => !isCounted(row) && (row.date === null || inPeriod(row, { range: period })));
  const drafts = allInvoices.filter((inv) => inv.status === 'draft').length;
  return {
    period,
    today,
    invoices,
    costs,
    excluded,
    result: resultForYear(allInvoices, rows, period),
    vat: vatReport(allInvoices, rows, period),
    categories: byCategory(rows, { range: period }),
    checks: checks({ invoices, costs, excluded, drafts, unmatchedReceipts, period, today }),
  };
}

function checks({ invoices, costs, excluded, drafts, unmatchedReceipts, period, today }) {
  const noReceipt = costs.filter((row) => row.flags.some((code) => NO_RECEIPT.includes(code))).length;
  const other = costs.filter((row) => row.flags.some((code) => !NO_RECEIPT.includes(code))).length;
  const older = period.first
    ? [...invoices.map((inv) => inv.invoice_date), ...costs.map((row) => row.date)].filter((date) => date < period.start).length : 0;
  const loose = unmatchedReceipts.length;
  const names = loose <= MAX_NAMED_FILES ? `: ${unmatchedReceipts.map((f) => f.name).join(', ')}` : '';
  return [
    drafts > 0 && `${plural(drafts, 'faktura är ett utkast', 'fakturor är utkast')} och ingår inte.`,
    excluded.length > 0 && `${plural(excluded.length, 'kostnadsrad räknas', 'kostnadsrader räknas')} inte, eftersom något i ${excluded.length === 1 ? 'den' : 'dem'} är fel. ${excluded.length === 1 ? 'Den' : 'De'} står sist i Kostnader.csv.`,
    noReceipt > 0 && `${plural(noReceipt, 'kostnad', 'kostnader')} saknar kvitto.`,
    other > 0 && `${plural(other, 'kostnad', 'kostnader')} behöver kontrolleras. Se kolumnen Att kontrollera i Kostnader.csv.`,
    loose > 0 && `${plural(loose, 'fil', 'filer')} i kvittomappen hör inte till någon kostnad i arket${names}.`,
    older > 0 && `${plural(older, 'post är daterad', 'poster är daterade')} före ${period.start} och ingår i det första räkenskapsåret.`,
    period.to > today && `Perioden är inte slut än. Underlaget visar läget ${today}.`,
  ].filter(Boolean);
}

// ---- CSV ----

/** Text som ett kalkylprogram skulle läsa som en formel får en apostrof först. */
const safeText = (value) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

function oreText(ore) {
  const abs = Math.abs(ore);
  return `${ore < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return oreText(value.ore);
  const text = typeof value === 'number' ? String(value) : safeText(String(value));
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** CSV som svenska Excel och Google Kalkylark öppnar rätt: BOM, semikolon och decimalkomma. Belopp är { ore }. */
export const csvText = (rows) => `\uFEFF${rows.map((row) => `${row.map(csvCell).join(';')}\r\n`).join('')}`;

const kr = (ore) => (ore === null ? null : { ore });

const invoiceRows = ({ invoices, today }) => [
  ['Nummer', 'Typ', 'Krediterar faktura', 'Kund', 'Fakturadatum', 'Förfallodatum', 'Period från', 'Period till',
    'Exkl. moms', 'Moms', 'Öresutjämning', 'Totalt', 'Status', 'Betald', 'PDF'],
  ...invoices.map((inv) => [inv.number, inv.is_credit_note ? 'Kreditfaktura' : 'Faktura', inv.credits_number, inv.customer_name,
    inv.invoice_date, inv.due_date, inv.period_from, inv.period_to, kr(inv.amount_ex_vat_ore), kr(inv.vat_ore), kr(inv.rounding_ore),
    kr(inv.total_ore), STATUS_LABEL[displayStatus(inv, today)], inv.paid_date ?? inv.refunded_date, pdfFileName(inv)]),
];

const costRow = (row, counted) => [row.rowNumber, counted ? 'Ja' : 'Nej', row.date, row.supplier, row.category, kr(row.amountInclOre),
  row.vatRate, kr(row.vatOre), kr(row.exVatOre), FOREIGN_TEXT[row.foreign], kr(row.reverseVatOre), row.receiptFile?.name ?? row.receipt,
  row.receiptFile?.webViewLink, row.note, row.flags.map((code) => FLAG_TEXT[code].label).join(', ')];

const costRows = ({ costs, excluded }) => [
  ['Rad i arket', 'Räknas', 'Datum', 'Leverantör', 'Kategori', 'Inkl. moms', 'Momssats %', 'Moms', 'Exkl. moms',
    'Utländskt köp', 'Omvänd moms', 'Kvitto', 'Länk till kvittot', 'Anteckning', 'Att kontrollera'],
  ...costs.map((row) => costRow(row, true)),
  ...excluded.map((row) => costRow(row, false)),
];

const vatRows = ({ vat }) => [
  ['Ruta', 'Beskrivning', 'Belopp'],
  ...vatBoxes(vat).map((b) => [b.box, b.label, kr(b.ore)]),
  [],
  ['Månad', 'Utgående moms', 'Ingående moms', 'Netto'],
  ...vat.months.map((m) => [m.month, kr(m.outOre), kr(m.inOre), kr(m.netOre)]),
];

export const handoverCsvFiles = (handover) => [['Fakturor.csv', invoiceRows], ['Kostnader.csv', costRows], ['Moms.csv', vatRows]]
  .map(([name, rows]) => ({ name, mimeType: 'text/csv', text: csvText(rows(handover)) }));

// ---- Mappen och sammanfattningen ----

/** now är en Date i lokal tid. Klockslaget gör att två underlag samma dag går att skilja åt. */
export function handoverFolderName(period, now) {
  const time = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join('.');
  return `Underlag ${period.label} (skapat ${todayIso(now)} ${time})`;
}

/** Innehållet i Sammanfattning.pdf (ritas av pdf/summary.js). company är raden från company_settings. */
export function summaryDocument(handover, company) {
  const { period, today, result, vat, categories, invoices, costs } = handover;
  return {
    title: 'Underlag',
    pdfTitle: `Underlag ${period.label}`,
    date: today,
    header: [['Bolag', company?.name], ['Organisationsnummer', company?.org_number], ['Period', period.label], ['Skapat', today]]
      .filter(([, value]) => value),
    sections: [
      { heading: 'Resultat', total: true, rows: [
        [`Fakturerat exkl. moms (${plural(invoices.length, 'faktura', 'fakturor')})`, formatKronor(result.revenueOre)],
        [`Kostnader exkl. moms (${plural(costs.length, 'kostnad', 'kostnader')})`, formatKronor(result.costOre)],
        ['Resultat före skatt', formatKronor(result.resultOre)],
      ] },
      { heading: 'Moms', total: true, rows: vatBoxes(vat).filter((b) => !b.optional || b.ore !== 0)
        .map((b) => [`Ruta ${b.box} ${b.label}`, formatKronor(b.ore)]) },
      ...(categories.length > 0
        ? [{ heading: 'Kostnader per kategori', rows: categories.map((c) => [c.category, formatKronor(c.exOre)]) }] : []),
    ],
    checks: handover.checks,
    contents: [
      'Fakturor.csv: periodens fakturor och kreditfakturor på fakturadatum.',
      'Kostnader.csv: periodens kostnader, med länk till varje kvitto i Drive.',
      'Moms.csv: rutorna i momsdeklarationen och momsen per månad.',
      ...(invoices.length > 0 ? ['Mappen Fakturor: fakturorna som PDF.'] : []),
    ],
    footer: FOOTER,
  };
}
