// Underlaget för Kostnader: arkets flik Kostnader och kvittomappen, lästa direkt från Drive varje gång.
// Inget sparas mellan anropen. Tolkning och kontroller görs i core/expenses.js.
import { parseExpenseSheet, checkExpenses } from './core/expenses.js';
import { GoogleError } from './google.js';

export const EXPENSE_TAB = 'Kostnader';

/** Id:na från company_settings. Kolumnerna kan saknas (03_drive.sql är inte körd): då är inget inställt. */
export async function driveIds(api) {
  try {
    const [row] = await api.select('company_settings', 'select=google_sheet_id,receipts_folder_id');
    return { sheetId: row?.google_sheet_id ?? null, folderId: row?.receipts_folder_id ?? null };
  } catch {
    return { sheetId: null, folderId: null };
  }
}

/**
 * Läser kostnaderna. Arket och mappen hämtas parallellt.
 * @returns {Promise<
 *   { status: 'ok', rows: object[], unmatchedReceipts: object[] }
 *   | { status: 'not_configured', missing: ('sheet'|'folder'|'google')[] }  // 'google': klient-id:t i config.js är tomt
 *   | { status: 'not_connected' }
 *   | { status: 'missing_headers', missingHeaders: string[] }
 *   | { status: 'error', error: GoogleError }>}
 */
export async function loadExpenses(api, google, today) {
  const { sheetId, folderId } = await driveIds(api);
  const missing = [sheetId ? null : 'sheet', folderId ? null : 'folder', google.isConfigured() ? null : 'google'].filter(Boolean);
  if (missing.length > 0) return { status: 'not_configured', missing };
  if (!google.isConnected()) return { status: 'not_connected' };

  let values;
  let files;
  try {
    [values, files] = await Promise.all([google.readSheet(sheetId, EXPENSE_TAB), google.listFolderTree(folderId)]);
  } catch (err) {
    if (err instanceof GoogleError) return { status: 'error', error: err };
    throw err;
  }
  const parsed = parseExpenseSheet(values);
  if (parsed.missingHeaders.length > 0) return { status: 'missing_headers', missingHeaders: parsed.missingHeaders };
  const { rows, unmatchedReceipts } = checkExpenses(parsed.rows, files, today);
  return { status: 'ok', rows, unmatchedReceipts };
}
