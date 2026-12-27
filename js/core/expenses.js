// Kostnader från arkets flik Kostnader: tolkning, kontroller, kvittomatchning och summor.
// Pengar är heltal i öre. Inget här läser från nätet eller webbläsaren.
import { dateInPeriod } from './fiscalYear.js';
import { divRound } from './math.js';
import { parseKronor, parseIsoDate, serialDateToIso } from './format.js';

export const REQUIRED_HEADERS = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats'];
export const NO_CATEGORY = 'Utan kategori';

export const EXPENSE_FLAG = {
  invalid_date: 'invalid_date',
  invalid_amount: 'invalid_amount',
  invalid_vat_rate: 'invalid_vat_rate',
  vat_too_large: 'vat_too_large',
  invalid_vat: 'invalid_vat',
  no_receipt: 'no_receipt',
  receipt_not_found: 'receipt_not_found',
  receipt_ambiguous: 'receipt_ambiguous',
  vat_differs: 'vat_differs',
  future_date: 'future_date',
  invalid_foreign: 'invalid_foreign',
  foreign_has_vat: 'foreign_has_vat',
  foreign_rate: 'foreign_rate',
};

export const FLAG_TEXT = {
  invalid_date: { severity: 'error', label: 'Datum saknas', message: 'Datum saknas eller är ogiltigt.' },
  invalid_amount: { severity: 'error', label: 'Belopp saknas', message: 'Belopp saknas, är inte ett tal eller är 0.' },
  invalid_vat_rate: { severity: 'error', label: 'Fel momssats', message: 'Momssatsen ska vara 25, 12, 6 eller 0.' },
  vat_too_large: { severity: 'error', label: 'Fel moms', message: 'Momsen är större än beloppet eller har fel tecken.' },
  invalid_vat: { severity: 'error', label: 'Ogiltig moms', message: 'Momsen är inte ett tal.' },
  no_receipt: { severity: 'warning', label: 'Kvitto saknas', message: 'Kolumnen Kvitto är tom.' },
  receipt_not_found: {
    severity: 'warning', label: 'Kvittot hittas inte',
    message: 'Det finns ingen fil med det namnet eller den länken i kvittomappen.',
  },
  receipt_ambiguous: { severity: 'warning', label: 'Flera kvitton', message: 'Flera filer i kvittomappen har det namnet.' },
  vat_differs: {
    severity: 'warning', label: 'Kontrollera moms',
    message: 'Momsen skiljer sig mer än 1 kr från den föreslagna.',
  },
  future_date: { severity: 'warning', label: 'Framtida datum', message: 'Datumet ligger efter idag.' },
  invalid_foreign: {
    severity: 'error', label: 'Fel utländskt köp', message: 'Utländskt köp ska vara EU eller Utanför EU.',
  },
  foreign_has_vat: {
    severity: 'warning', label: 'Svensk moms på utländskt köp',
    message: 'Utländskt köp ska inte ha svensk moms på kvittot.',
  },
  foreign_rate: {
    severity: 'error', label: 'Fel momssats',
    message: 'Utländska köp räknas med 25 % moms. Ändra momssatsen eller stäm av med redovisningskonsulten.',
  },
};

const MAX_ORE = 10_000_000_000; // 100 000 000 kr, som parseKronor
const VAT_RATES = [25, 12, 6, 0];
const VAT_TOLERANCE_ORE = 100;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const RECEIPT_FLAGS = [EXPENSE_FLAG.no_receipt, EXPENSE_FLAG.receipt_not_found,
  EXPENSE_FLAG.receipt_ambiguous, EXPENSE_FLAG.future_date];

// ---- Celler ----

const isEmpty = (cell) => cell === undefined || cell === null || (typeof cell === 'string' && cell.trim() === '');
const text = (cell) => (isEmpty(cell) ? '' : String(cell).trim());

// Ett tal i kronor till öre via decimaltexten, utan flyttalsavrundning.
function numberToOre(value) {
  if (!Number.isFinite(value)) return null;
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(String(value));
  if (!match) return null; // exponentform
  const [, sign, whole, fraction = ''] = match;
  const digits = fraction.padEnd(3, '0');
  let ore = Number(whole) * 100 + Number(digits.slice(0, 2));
  if (digits[2] >= '5') ore += 1;
  if (!Number.isSafeInteger(ore) || ore > MAX_ORE) return null;
  return sign && ore !== 0 ? -ore : ore;
}

export function kronorToOre(value) {
  if (typeof value === 'number') return numberToOre(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const negative = trimmed.startsWith('-') || trimmed.startsWith('−');
  const ore = parseKronor(negative ? trimmed.slice(1) : trimmed);
  if (ore === null) return null;
  return negative && ore !== 0 ? -ore : ore;
}

export function parseVatRate(value) {
  if (typeof value === 'number') {
    if (VAT_RATES.includes(value)) return value;
    const percent = { 0.25: 25, 0.12: 12, 0.06: 6 }[value];
    return percent ?? null;
  }
  if (typeof value !== 'string') return null;
  const match = /^([0-9]+)\s*%?$/.exec(value.trim());
  if (!match) return null;
  const rate = Number(match[1]);
  return VAT_RATES.includes(rate) ? rate : null;
}

export function suggestedVatOre(amountInclOre, vatRate) {
  return divRound(amountInclOre * vatRate, 100 + vatRate);
}

const FOREIGN = new Map([['eu', 'eu'], ['utanför eu', 'non_eu']]);

function parseDate(cell) {
  if (typeof cell === 'number') {
    const iso = serialDateToIso(cell);
    return iso === null ? null : parseIsoDate(iso);
  }
  return typeof cell === 'string' ? parseIsoDate(cell) : null;
}

// ---- Arket ----

const headerKey = (name) => name.trim().normalize('NFC').toLowerCase();

export function parseExpenseSheet(values) {
  const header = Array.isArray(values?.[0]) ? values[0] : [];
  const column = new Map();
  header.forEach((cell, index) => {
    const key = headerKey(text(cell));
    if (key && !column.has(key)) column.set(key, index);
  });
  const missingHeaders = REQUIRED_HEADERS.filter((name) => !column.has(headerKey(name)));
  if (missingHeaders.length > 0) return { rows: [], missingHeaders };

  const rows = [];
  for (let i = 1; i < values.length; i += 1) {
    const line = Array.isArray(values[i]) ? values[i] : [];
    const cell = (name) => {
      const index = column.get(headerKey(name));
      return index === undefined ? undefined : line[index];
    };
    if (isEmpty(cell('Datum')) && isEmpty(cell('Leverantör')) && isEmpty(cell('Belopp inkl. moms'))) continue;
    rows.push(parseRow(i + 1, cell));
  }
  return { rows, missingHeaders: [] };
}

function parseRow(rowNumber, cell) {
  const flags = [];
  const date = parseDate(cell('Datum'));
  if (date === null) flags.push(EXPENSE_FLAG.invalid_date);

  const amountInclOre = kronorToOre(cell('Belopp inkl. moms'));
  if (amountInclOre === null || amountInclOre === 0) flags.push(EXPENSE_FLAG.invalid_amount);
  const amount = amountInclOre === 0 ? null : amountInclOre;

  const vatRate = parseVatRate(cell('Momssats'));
  if (vatRate === null) flags.push(EXPENSE_FLAG.invalid_vat_rate);

  const foreignText = text(cell('Utländskt köp')).toLowerCase();
  const foreign = FOREIGN.get(foreignText) ?? null;
  if (foreignText !== '' && foreign === null) flags.push(EXPENSE_FLAG.invalid_foreign);

  const vatGiven = !isEmpty(cell('Moms'));
  if (foreign !== null) return foreignRow(rowNumber, cell, { flags, date, amountInclOre, amount, vatRate, vatGiven, foreign });
  const suggested = amount !== null && vatRate !== null ? suggestedVatOre(amount, vatRate) : null;
  let vatOre = null;
  if (vatGiven) {
    vatOre = kronorToOre(cell('Moms'));
    const fits = vatOre !== null && amount !== null
      && (amount > 0 ? vatOre >= 0 && vatOre <= amount : vatOre <= 0 && vatOre >= amount);
    if (vatOre === null) flags.push(EXPENSE_FLAG.invalid_vat);
    else if (amount !== null && !fits) flags.push(EXPENSE_FLAG.vat_too_large);
    else if (suggested !== null && Math.abs(vatOre - suggested) > VAT_TOLERANCE_ORE) flags.push(EXPENSE_FLAG.vat_differs);
  } else {
    vatOre = suggested;
  }

  return buildRow(rowNumber, cell, {
    date, amountInclOre, vatRate, vatOre, vatGiven,
    exVatOre: amount !== null && vatOre !== null ? amount - vatOre : null,
    foreign: null, reverseVatOre: 0, flags,
  });
}

// Utländskt köp: beloppet är utan svensk moms, och den omvända momsen räknas på det.
function foreignRow(rowNumber, cell, { flags, date, amountInclOre, amount, vatRate, vatGiven, foreign }) {
  if (vatRate === 12 || vatRate === 6 || vatRate === 0) flags.push(EXPENSE_FLAG.foreign_rate);
  if (vatGiven) {
    const given = kronorToOre(cell('Moms'));
    if (given === null) flags.push(EXPENSE_FLAG.invalid_vat);
    else if (given !== 0) flags.push(EXPENSE_FLAG.foreign_has_vat);
  }
  return buildRow(rowNumber, cell, {
    date, amountInclOre, vatRate, vatOre: amount === null ? null : 0, vatGiven,
    exVatOre: amount,
    foreign,
    reverseVatOre: amount !== null && vatRate !== null ? divRound(amount * vatRate, 100) : 0,
    flags,
  });
}

function buildRow(rowNumber, cell, fields) {
  return {
    rowNumber,
    date: fields.date,
    supplier: text(cell('Leverantör')),
    amountInclOre: fields.amountInclOre,
    vatRate: fields.vatRate,
    vatOre: fields.vatOre,
    vatGiven: fields.vatGiven,
    exVatOre: fields.exVatOre,
    foreign: fields.foreign,
    reverseVatOre: fields.reverseVatOre,
    category: text(cell('Kategori')) || NO_CATEGORY,
    receipt: text(cell('Kvitto')),
    note: text(cell('Anteckning')),
    flags: fields.flags,
    receiptFile: null,
    receiptMatches: [],
  };
}

// ---- Drive-id och kvitton ----

export function parseDriveId(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  const url = /\/(?:spreadsheets(?:\/u\/[0-9]+)?\/d|folders|file\/d)\/([A-Za-z0-9_-]+)/.exec(s)
    ?? /[?&]id=([A-Za-z0-9_-]+)/.exec(s);
  const id = url ? url[1] : s;
  return DRIVE_ID.test(id) ? id : null;
}

const byPath = (a, b) => {
  const x = `${a.folderPath}/${a.name}`;
  const y = `${b.folderPath}/${b.name}`;
  return x < y ? -1 : x > y ? 1 : 0;
};
const nameKey = (name) => name.trim().normalize('NFC').toLowerCase();
const withoutExtension = (key) => key.replace(/\.[a-z0-9]{1,5}$/, '');

export function checkExpenses(rows, files, today) {
  const sorted = [...files].sort(byPath);
  const keyed = sorted.map((f) => {
    const key = nameKey(f.name);
    return { file: f, key, bare: withoutExtension(key) };
  });
  const pointedAt = new Set();

  const checked = rows.map((row) => {
    const flags = row.flags.filter((code) => !RECEIPT_FLAGS.includes(code));
    let receiptMatches = [];
    if (row.receipt === '') {
      flags.push(EXPENSE_FLAG.no_receipt);
    } else {
      const key = nameKey(row.receipt);
      const id = parseDriveId(row.receipt);
      receiptMatches = keyed
        .filter((k) => k.key === key || k.bare === key || (id !== null && k.file.id === id))
        .map((k) => k.file);
      if (receiptMatches.length === 0) flags.push(EXPENSE_FLAG.receipt_not_found);
      if (receiptMatches.length > 1) flags.push(EXPENSE_FLAG.receipt_ambiguous);
    }
    receiptMatches.forEach((f) => pointedAt.add(f));
    if (row.date !== null && row.date > today) flags.push(EXPENSE_FLAG.future_date);
    return { ...row, flags, receiptFile: receiptMatches[0] ?? null, receiptMatches };
  });

  return { rows: checked, unmatchedReceipts: sorted.filter((f) => !pointedAt.has(f)) };
}

// ---- Summor ----

export function isCounted(row) {
  return !row.flags.some((code) => FLAG_TEXT[code]?.severity === 'error');
}

/** range = { from?, to } är ett datumintervall, t.ex. ett räkenskapsår. */
export function inPeriod(row, { month, year, range, category } = {}) {
  if ((month || year || range) && row.date === null) return false;
  if (month && !row.date.startsWith(month)) return false;
  if (year && !row.date.startsWith(year)) return false;
  if (range && !dateInPeriod(row.date, range)) return false;
  return !category || row.category === category;
}

const selected = (rows, filter) => rows.filter((row) => isCounted(row) && inPeriod(row, filter));

export function expenseTotals(rows, filter) {
  const totals = { inclOre: 0, vatOre: 0, exOre: 0, count: 0 };
  for (const row of selected(rows, filter)) {
    totals.inclOre += row.amountInclOre;
    totals.vatOre += row.vatOre;
    totals.exOre += row.exVatOre;
    totals.count += 1;
  }
  return totals;
}

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function byCategory(rows, filter) {
  const groups = new Map();
  for (const row of selected(rows, filter)) {
    const group = groups.get(row.category) ?? { category: row.category, exOre: 0, count: 0 };
    group.exOre += row.exVatOre;
    group.count += 1;
    groups.set(row.category, group);
  }
  const rank = (name) => (name === NO_CATEGORY ? 1 : 0);
  return [...groups.values()].sort((a, b) => rank(a.category) - rank(b.category)
    || compareText(a.category.toLowerCase(), b.category.toLowerCase())
    || compareText(a.category, b.category));
}
