// Det första räkenskapsåret från company_settings (supabase/05_rakenskapsar.sql). Årens gränser räknas i core/fiscalYear.js.
import { ApiError } from './api.js';
import { fiscalYearError } from './core/fiscalYear.js';

export const FISCAL_COLUMNS = ['first_fiscal_year_start', 'first_fiscal_year_end'];

/**
 * { installed, setting }. installed är false när kolumnerna saknas (05 är inte körd). setting är { start, end }, eller
 * null när kalenderår gäller. Andra fel kastas vidare: annars skulle fel år visas utan att det syns.
 */
export async function readFiscalSetting(api) {
  let row;
  try {
    [row] = await api.select('company_settings', `select=${FISCAL_COLUMNS.join(',')}`);
  } catch (err) {
    if (!(err instanceof ApiError && ['42703', 'PGRST204'].includes(err.code))) throw err;
    return { installed: false, setting: null };
  }
  const start = row?.first_fiscal_year_start ?? null;
  const end = row?.first_fiscal_year_end ?? null;
  const valid = start !== null && end !== null && fiscalYearError(start, end) === null;
  return { installed: true, setting: valid ? { start, end } : null };
}
