// Underlaget för Översikt: tidposter och fakturor från databasen. Siffrorna räknas i core/dashboard.js.
import { entryState } from './core/dashboard.js';
import { readFiscalSetting } from './fiscalData.js';

/** Tidposten med projektets och kundens pris, kundens namn och fakturans status (supabase/02_fakturering.sql). */
export const DASH_TIME_SELECT = 'select=id,date,minutes,project_id,'
  + 'projects(customer_id,hourly_rate_ore,customers(name,hourly_rate_ore)),invoice_id,invoices(status)';

/** Kolumnerna i invoice_list som Översikt använder (displayStatus, countsAsPaidIn, countsAsRevenue och summorna). */
const INVOICE_SELECT = 'select=id,customer_id,customer_name,status,is_credit_note,is_credited,original_paid,'
  + 'invoice_date,due_date,paid_date,refunded_date,total_ore,amount_ex_vat_ore,vat_ore';

/**
 * En rad från PostgREST som DashEntry. Priset är projektets, annars kundens.
 * @returns {import('./core/dashboard.js').DashEntry}
 */
export function toDashEntry(r) {
  const project = r.projects ?? {};
  const customer = project.customers ?? {};
  return {
    date: r.date,
    minutes: r.minutes,
    projectId: r.project_id,
    customerId: project.customer_id ?? null,
    customerName: customer.name ?? '',
    rateOre: project.hourly_rate_ore ?? customer.hourly_rate_ore ?? null,
    state: entryState(r.invoice_id, r.invoices?.status),
  };
}

/**
 * All tid och alla fakturor, sida för sida (selectAll).
 * @returns {Promise<{ entries: import('./core/dashboard.js').DashEntry[], invoices: object[], fiscalSetting: { start: string, end: string }|null }>}
 */
export async function loadDashboard(api) {
  const [rows, invoices, fiscal] = await Promise.all([
    api.selectAll('time_entries', `${DASH_TIME_SELECT}&order=id`),
    api.selectAll('invoice_list', `${INVOICE_SELECT}&order=id`),
    readFiscalSetting(api),
  ]);
  return { entries: rows.map(toDashEntry), invoices, fiscalSetting: fiscal.setting };
}
