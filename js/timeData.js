// Tidposter från databasen: urval, mappning till TimeRow och projektval.
import { entryState } from './core/dashboard.js';

/** Kolumnerna för en tidpost med projekt, kund och faktura (supabase/02_fakturering.sql). */
export const TIME_SELECT = 'select=id,date,minutes,notes,project_id,projects(name,customer_id,customers(name)),invoice_id,invoices(number,status)';

/**
 * Plattar ut en rad från PostgREST (med inbäddat projekt och kund). Den enda mappningen till TimeRow.
 * @returns {import('./core/timeReport.js').TimeRow}
 */
export function toTimeRow(r) {
  return {
    id: r.id,
    date: r.date,
    minutes: r.minutes,
    notes: r.notes ?? '',
    projectId: r.project_id,
    projectName: r.projects?.name ?? '',
    customerId: r.projects?.customer_id ?? null,
    customerName: r.projects?.customers?.name ?? '',
    invoiceId: r.invoice_id ?? null,
    invoiceStatus: r.invoices?.status ?? null,
    invoiceNumber: r.invoices?.number ?? null,
  };
}

/**
 * Tid på en utfärdad eller betald faktura är låst: databasen (time_entries_block_invoiced) vägrar att ändra eller
 * ta bort den. Tid på ett utkast får ändras, eftersom databasen räknar om utkastet. Krediteras fakturan frigörs
 * tiden (invoice_id blir null). Saknas fakturans status räknas raden som låst, så att sidan aldrig erbjuder
 * något som databasen vägrar.
 */
export function isLockedRow(row) {
  return entryState(row.invoiceId, row.invoiceStatus) === 'billed';
}

export const projectLabel = (customerName, projectName) => `${customerName} – ${projectName}`;

/**
 * Projekten som går att välja: aktiva projekt hos aktiva kunder, sorterade på etiketten.
 * @returns {{ id: number, customerId: number, label: string }[]}
 */
export function projectOptions(customers, projects) {
  const active = new Map(customers.filter((c) => c.is_active).map((c) => [c.id, c]));
  return projects
    .filter((p) => p.is_active && active.has(p.customer_id))
    .map((p) => ({ id: p.id, customerId: p.customer_id, label: projectLabel(active.get(p.customer_id).name, p.name) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'sv'));
}

/** Månaden i en adress som m=ÅÅÅÅ-MM, eller null om värdet saknas eller är trasigt. */
export function parseMonth(m) {
  const match = /^([0-9]{4})-([0-9]{2})$/.exec(m ?? '');
  const year = match ? Number(match[1]) : 0;
  const month = match ? Number(match[2]) : 0;
  return year >= 1 && month >= 1 && month <= 12 ? { year, month } : null;
}

/** Månaden i adressens m=ÅÅÅÅ-MM. Saknas den eller är den trasig gäller dagens månad. */
export function monthParam(m, today) {
  return parseMonth(m) ?? { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}
