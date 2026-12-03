// Fakturans innehåll som färdiga strängar, så att PDF:en och sidan inte fattar några egna beslut.
// Ren funktion: ingen DOM och inga anrop. Underlaget är momslagen (2023:200) 17 kap.
import { formatHours, formatKronor } from './format.js';
import { dueDate, paymentTermsText } from './invoice.js';
import { parseNotes } from './notes.js';

/**
 * @typedef {import('./notes.js').NoteItem} NoteItem
 * @typedef {{ description: string, quantity: string, unitPrice: string, amount: string }} DocumentLine
 * @typedef {{ date: string, project: string|null, hours: string, notes: NoteItem[] }} SpecificationRow
 * @typedef {{
 *   title: string, isDraft: boolean, pdfTitle: string, invoiceDate: string,
 *   header: [string, string][], sellerLines: string[], buyerLines: string[], periodLine: string,
 *   lines: DocumentLine[], totals: [string, string][], paymentLines: string[],
 *   note: string|null, footer: string|null, specification: SpecificationRow[]|null,
 * }} InvoiceDocument
 */

const DRAFT_NUMBER = 'Sätts vid utfärdande';

// Trimmad text, eller null om fältet är tomt.
function filled(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

function addressLines(address) {
  return (filled(address) ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '');
}

function labelled(label, value) {
  const text = filled(value);
  return text === null ? [] : [`${label}: ${text}`];
}

function sellerLines(s) {
  return [
    ...(filled(s.name) ? [filled(s.name)] : []),
    ...addressLines(s.address),
    ...labelled('Org.nr', s.org_number),
    ...labelled('Säte', s.seat),
    ...labelled('Momsreg.nr', s.vat_number),
    ...(s.f_tax_approved ? ['Godkänd för F-skatt'] : []),
    ...labelled('E-post', s.email),
    ...labelled('Telefon', s.phone),
  ];
}

function buyerLines(c) {
  return [
    ...(filled(c.name) ? [filled(c.name)] : []),
    ...addressLines(c.address),
    ...labelled('Org.nr', c.org_number),
    ...labelled('Momsreg.nr', c.vat_number),
    ...labelled('Er referens', c.reference),
  ];
}

function paymentLines(s, numberText) {
  const clearing = filled(s.clearing_number);
  const account = filled(s.account_number);
  const iban = filled(s.iban);
  const bic = filled(s.bic);
  return [
    ...labelled('Bank', s.bank_name),
    ...(clearing && account ? [`Clearingnummer: ${clearing}, kontonummer: ${account}`] : []),
    ...labelled('Bankgiro', s.bankgiro),
    ...(iban && bic ? [`IBAN: ${iban}, BIC: ${bic}`] : []),
    numberText === null
      ? 'Ange fakturanumret som referens vid betalning.'
      : `Ange fakturanummer ${numberText} som referens vid betalning.`,
  ];
}

function specificationRows(rows) {
  const sorted = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row.date < b.row.date ? -1 : a.row.date > b.row.date ? 1 : a.index - b.index))
    .map(({ row }) => row);
  const severalProjects = new Set(sorted.map((row) => row.projectName)).size > 1;
  return sorted.map((row) => ({
    date: row.date,
    project: severalProjects ? row.projectName : null,
    hours: formatHours(row.minutes),
    notes: parseNotes(row.notes),
  }));
}

/**
 * Bygger fakturans dokument. Alla belopp tas från de sparade heltalen (radernas `amount_ore` och
 * fakturans summor); en utfärdad fakturas summor räknas aldrig om.
 *
 * @param {object} input
 * @param {object} input.invoice En rad från `invoice_list`.
 * @param {object[]} input.lines Fakturans `invoice_lines`, sorterade på `id`. De visas i den ordningen.
 * @param {{date: string, projectName: string, minutes: number, notes: string}[]} input.specification
 *   Frysta rader för utfärdade fakturor och tidposterna för utkast. Sorteras på datum och sedan given ordning.
 * @param {object} input.settings Raden från `company_settings`. En utfärdad faktura visar i stället
 *   `invoice.seller_snapshot` (bolagets uppgifter när den utfärdades) om den finns; ett utkast visar alltid
 *   inställningarna.
 * @param {object} input.customer Kunden. En utfärdad faktura visar `invoice.customer_snapshot` om den finns;
 *   ett utkast visar kunden och får förfallodatum från dess `payment_terms_days`.
 * @param {number|null} [input.creditsNumber] Originalets nummer för en kreditfaktura
 *   (annars `invoice.credits_number`).
 * @param {string} input.today Dagens lokala datum, ÅÅÅÅ-MM-DD. Används för utkast.
 * @returns {InvoiceDocument}
 */
export function buildInvoiceDocument({ invoice, lines, specification, settings, customer, creditsNumber, today }) {
  const isDraft = invoice.status === 'draft';
  const isCredit = Boolean(invoice.is_credit_note);
  const title = isCredit ? 'Kreditfaktura' : 'Faktura';
  const numberText = isDraft ? null : String(invoice.number);
  const invoiceDate = isDraft ? today : invoice.invoice_date;
  const buyer = isDraft ? customer : (invoice.customer_snapshot ?? customer);
  const seller = isDraft ? settings : (invoice.seller_snapshot ?? settings);

  const header = [];
  if (isCredit) {
    // Titeln säger redan Kreditfaktura; hänvisningen är den obligatoriska kopplingen till originalet.
    header.push(
      ['Fakturanummer', numberText ?? DRAFT_NUMBER],
      ['Fakturadatum', invoiceDate],
      ['Krediterar faktura nr', String(creditsNumber ?? invoice.credits_number)],
    );
  } else {
    const due = isDraft ? dueDate(today, customer.payment_terms_days) : invoice.due_date;
    header.push(
      ['Fakturanummer', numberText ?? DRAFT_NUMBER],
      ['Fakturadatum', invoiceDate],
      ['Förfallodatum', due],
      ['Betalningsvillkor', paymentTermsText(invoiceDate, due)],
    );
  }

  const totals = [
    ['Summa exkl. moms', formatKronor(invoice.amount_ex_vat_ore)],
    [`Moms ${invoice.vat_rate_percent} %`, formatKronor(invoice.vat_ore)],
    ...(invoice.rounding_ore !== 0 ? [['Öresutjämning', formatKronor(invoice.rounding_ore)]] : []),
    [isCredit ? 'Att återfå' : 'Att betala', formatKronor(invoice.total_ore)],
  ];

  return {
    title,
    isDraft,
    pdfTitle: isDraft ? `${title} (utkast)` : `${title} ${numberText}`,
    invoiceDate,
    header,
    sellerLines: sellerLines(seller),
    buyerLines: buyerLines(buyer),
    periodLine: `Period: ${invoice.period_from} – ${invoice.period_to}`,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: formatHours(line.minutes),
      unitPrice: `${formatKronor(line.hourly_rate_ore)}/h`,
      amount: formatKronor(line.amount_ore),
    })),
    totals,
    paymentLines: isCredit ? [] : paymentLines(seller, numberText),
    note: filled(invoice.note),
    footer: filled(seller.invoice_footer),
    specification: isCredit || !invoice.include_specification ? null : specificationRows(specification),
  };
}
