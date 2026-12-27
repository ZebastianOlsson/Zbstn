// Fakturor från databasen: urval i listan, filnamn, underlaget för fakturans dokument och PDF:en som sparas.
// Allt som läses här kommer direkt från databasen. Belopp räknas aldrig om, utom förhandssumman för en ny faktura.
import { ApiError, MESSAGES } from './api.js';
import { displayStatus, lineAmount, invoiceTotals, countsAsRevenue } from './core/invoice.js';
import { buildInvoiceDocument } from './core/invoiceDocument.js';
import { countsAsPaidIn } from './core/dashboard.js';

export const PDF_BUCKET = 'fakturor';
const NOT_FOUND = 'Fakturan finns inte.';

/** Statusfiltrets val och de visade statusar (displayStatus) som hör till varje val. */
const STATUS_GROUPS = {
  draft: ['draft'],
  unpaid: ['issued', 'overdue'],
  paid: ['paid'],
  credit: ['credited', 'credit_note', 'refund_due', 'refunded'],
};

/**
 * Rader från invoice_list som passar filtret. status 'all' eller okänt värde tar med alla, och customerId
 * (tal eller text) tomt eller null tar med alla kunder. paidYear (ÅÅÅÅ) tar bara med det som räknas in i Betalt i
 * år (countsAsPaidIn); tomt eller null tar med alla. revenuePeriod (ÅÅÅÅ eller ÅÅÅÅ-MM) tar exakt med det som
 * räknas som intäkt i perioden (countsAsRevenue; 'ÅÅÅÅ', 'ÅÅÅÅ-MM' eller { from?, to }), och då gäller varken status eller kund. Ordningen behålls.
 * @param {object[]} rows
 * @param {{ status?: string, customerId?: number|string|null, paidYear?: string|null, revenuePeriod?: string|null }} filter
 * @param {string} today ÅÅÅÅ-MM-DD, för förfallna
 */
export function filterInvoices(rows, { status = 'all', customerId = null, paidYear = null, revenuePeriod = null } = {}, today) {
  if (revenuePeriod) return rows.filter((r) => countsAsRevenue(r, revenuePeriod));
  const statuses = STATUS_GROUPS[status] ?? null;
  const customer = customerId == null || customerId === '' ? null : String(customerId);
  return rows.filter((r) => (statuses === null || statuses.includes(displayStatus(r, today)))
    && (customer === null || String(r.customer_id) === customer)
    && (!paidYear || countsAsPaidIn(r, paidYear)));
}

/** Namnet på den nedladdade filen: Faktura-7.pdf, Kreditfaktura-8.pdf eller Utkast-12.pdf. */
export function pdfFileName(invoice) {
  if (invoice.status === 'draft') return `Utkast-${invoice.id}.pdf`;
  return `${invoice.is_credit_note ? 'Kreditfaktura' : 'Faktura'}-${invoice.number}.pdf`;
}

/**
 * Sökvägen i lagringsfickan fakturor: <userId>/faktura-7.pdf. Kreditfakturor har nummer i samma serie och får
 * samma slags namn. Bara för utfärdade fakturor.
 */
export function pdfPath(userId, invoice) {
  return `${userId}/faktura-${invoice.number}.pdf`;
}

/**
 * Förhandssumman för en ny faktura, räknad som databasen gör (zb_rebuild_draft): en rad per projekt där
 * minuterna summeras före avrundningen, och sedan summorna med moms och öresutjämning.
 * @param {{ projectId: number, minutes: number, rateOre: number }[]} entries
 */
export function previewTotals(entries) {
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.projectId}:${e.rateOre}`;
    const group = groups.get(key) ?? { minutes: 0, rateOre: e.rateOre };
    group.minutes += e.minutes;
    groups.set(key, group);
  }
  return invoiceTotals([...groups.values()].map((g) => lineAmount(g.minutes, g.rateOre)));
}

/** Saknade uppgifter från invoice_readiness med var de fylls i: kundens på Kunder, resten på Inställningar. */
export function readinessLinks(missing) {
  return missing.map((text) => (text.startsWith('kundens ')
    ? { text, href: '#/kunder', link: 'Kunder' }
    : { text, href: '#/installningar', link: 'Inställningar' }));
}

/**
 * Ofakturerad tid för kunden i perioden, i datumordning, med projektets pris (annars kundens).
 * @param {object} customer raden från customers (id, hourly_rate_ore)
 * @returns {Promise<{ id: number, date: string, minutes: number, notes: string, projectId: number,
 *   projectName: string, rateOre: number }[]>}
 */
export async function unbilledEntries(api, customer, from, to) {
  const projects = await api.selectAll('projects', `select=id,name,hourly_rate_ore&customer_id=eq.${customer.id}&order=id`);
  if (projects.length === 0) return [];
  const byId = new Map(projects.map((p) => [p.id, p]));
  const rows = await api.selectAll('time_entries', `select=id,date,minutes,notes,project_id&invoice_id=is.null`
    + `&project_id=in.(${projects.map((p) => p.id).join(',')})&date=gte.${from}&date=lte.${to}&order=date.asc,id.asc`);
  return rows.map((r) => {
    const project = byId.get(r.project_id);
    return {
      id: r.id, date: r.date, minutes: r.minutes, notes: r.notes ?? '', projectId: r.project_id,
      projectName: project.name, rateOre: project.hourly_rate_ore ?? customer.hourly_rate_ore,
    };
  });
}

/**
 * Underlaget för buildInvoiceDocument, läst på nytt från databasen: raden i invoice_list, raderna i id-ordning,
 * specifikationen på datum och id, bolagets uppgifter och kunden. För en utfärdad faktura är specifikationen de
 * frysta raderna och kunden de sparade kunduppgifterna; för ett utkast tidposterna på utkastet och kundens rad.
 * Bolagets uppgifter läses alltid, men en utfärdad faktura visar dem som sparades på den (seller_snapshot i
 * raden) och använder inställningarna bara om sådana saknas (fakturor utfärdade före den kolumnen).
 * Specifikationens rader har också id (tidpostens id för ett utkast).
 */
export async function documentInput(api, invoiceId, today) {
  const [invoice] = await api.select('invoice_list', `select=*&id=eq.${invoiceId}`);
  if (!invoice) throw new ApiError(NOT_FOUND);
  const isDraft = invoice.status === 'draft';
  const [lines, specification, [settings], customer] = await Promise.all([
    api.selectAll('invoice_lines', `select=*&invoice_id=eq.${invoice.id}&order=id.asc`),
    isDraft ? draftEntries(api, invoice.id) : frozenSpecification(api, invoice.id),
    api.select('company_settings', 'select=*'),
    isDraft
      ? api.select('customers', `select=*&id=eq.${invoice.customer_id}`).then(([c]) => c ?? { name: invoice.customer_name })
      : Promise.resolve(invoice.customer_snapshot ?? { name: invoice.customer_name }),
  ]);
  return { invoice, lines, specification, settings: settings ?? {}, customer, today };
}

async function draftEntries(api, invoiceId) {
  const rows = await api.selectAll('time_entries',
    `select=id,date,minutes,notes,project_id,projects(name)&invoice_id=eq.${invoiceId}&order=date.asc,id.asc`);
  return rows.map((r) => ({
    id: r.id, date: r.date, projectName: r.projects?.name ?? '', minutes: r.minutes, notes: r.notes ?? '', projectId: r.project_id,
  }));
}

async function frozenSpecification(api, invoiceId) {
  const rows = await api.selectAll('invoice_specification', `select=*&invoice_id=eq.${invoiceId}&order=date.asc,id.asc`);
  return rows.map((r) => ({ id: r.id, date: r.date, projectName: r.project_name, minutes: r.minutes, notes: r.notes }));
}

/**
 * Skapar, sparar och kopplar PDF:en för en utfärdad faktura. Allt läses på nytt från databasen, så att PDF:en
 * aldrig bygger på det som en sida visade tidigare.
 * 1. renderar PDF:en med render(doc) → bytes
 * 2. laddar upp den till lagringsfickan fakturor på pdfPath (en fil som redan finns räknas som lyckad, eftersom
 *    ett tidigare försök kan ha laddat upp den utan att hinna koppla den)
 * 3. kopplar den med set_invoice_pdf
 * Har fakturan redan en PDF görs ingenting. Svarar med sökvägen.
 * @param {{ id: number }} invoice fakturan (bara id används)
 * @param {(doc: import('./core/invoiceDocument.js').InvoiceDocument) => Promise<Uint8Array>} render
 */
export async function ensurePdf(api, invoice, render) {
  const input = await documentInput(api, invoice.id, null);
  const fresh = input.invoice;
  if (fresh.status === 'draft') throw new Error(`Faktura ${fresh.id} är ett utkast och får ingen sparad PDF.`);
  if (fresh.pdf_path) return fresh.pdf_path;
  const userId = api.session()?.userId;
  if (!userId) throw new ApiError(MESSAGES.signedOut);
  const bytes = await render(buildInvoiceDocument({ ...input, today: fresh.invoice_date }));
  const path = pdfPath(userId, fresh);
  await api.upload(PDF_BUCKET, path, bytes, 'application/pdf');
  await api.rpc('set_invoice_pdf', { p_invoice_id: fresh.id, p_path: path });
  return path;
}
