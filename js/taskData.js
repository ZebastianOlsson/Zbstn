// Tidslinjens uppgifter i databasen (supabase/07_tidslinje.sql) och underlaget till sidan Tidslinje.
import { ApiError } from './api.js';
import { DASH_TIME_SELECT, toDashEntry } from './dashboardData.js';
import { readFiscalSetting } from './fiscalData.js';

const TABLE = 'company_tasks';
export const TASK_SELECT = 'select=id,due_date,title,category,note,link,done_on,auto_key';
const INVOICE_SELECT = 'select=id,number,customer_name,status,is_credit_note,is_credited,original_paid,invoice_date,due_date,'
  + 'paid_date,refunded_date,period_to';

/** { installed, rows }. installed är false när tabellen saknas (07 är inte körd). Andra fel kastas vidare. */
export async function loadTasks(api) {
  try {
    return { installed: true, rows: await api.selectAll(TABLE, `${TASK_SELECT}&order=id`) };
  } catch (err) {
    if (!(err instanceof ApiError && ['42P01', 'PGRST205'].includes(err.code))) throw err;
    return { installed: false, rows: [] };
  }
}

export async function loadTimeline(api) {
  const [tasks, entries, invoices, fiscal] = await Promise.all([
    loadTasks(api),
    api.selectAll('time_entries', `${DASH_TIME_SELECT}&order=id`),
    api.selectAll('invoice_list', `${INVOICE_SELECT}&order=id`),
    readFiscalSetting(api),
  ]);
  return { tasks, entries: entries.map(toDashEntry), invoices, fiscalSetting: fiscal.setting };
}

export const addTasks = (api, tasks) => api.insert(TABLE, tasks);

/** Svarar med den ändrade raden, eller undefined när den inte finns längre. */
export const changeTask = async (api, id, patch) => (await api.update(TABLE, `id=eq.${id}`, patch))[0];

export const removeTask = (api, id) => api.remove(TABLE, `id=eq.${id}`);
