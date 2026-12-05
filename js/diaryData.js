// Dagboken från Drive: arkets flik Dagbok jämförd med appens tid. Inget sparas mellan anropen.
// Tolkning görs i core/sheetPaste.js och jämförelsen i core/diaryDrive.js.
import { parseSheetValues } from './core/sheetPaste.js';
import { compareDiary } from './core/diaryDrive.js';
import { driveIds } from './expenseData.js';
import { GoogleError } from './google.js';

export const DIARY_TAB = 'Dagbok';

/**
 * Läser dagboken och jämför med appens tid. Bara kalkylarket behövs, inte kvittomappen.
 * @returns {Promise<
 *   { status: 'ok', parsed: object, newCount: number, existingCount: number, differs: object[] }
 *   | { status: 'not_configured', missing: ('sheet'|'google')[] }
 *   | { status: 'not_connected' }
 *   | { status: 'missing_headers', missingHeaders: string[] }
 *   | { status: 'error', error: GoogleError }>}
 */
export async function loadDiary(api, google) {
  const { sheetId } = await driveIds(api);
  const missing = [sheetId ? null : 'sheet', google.isConfigured() ? null : 'google'].filter(Boolean);
  if (missing.length > 0) return { status: 'not_configured', missing };
  if (!google.isConnected()) return { status: 'not_connected' };

  let values;
  let rows;
  try {
    [values, rows] = await Promise.all([
      google.readSheet(sheetId, DIARY_TAB),
      api.selectAll('time_entries', 'select=date,minutes,projects(customers(name))&order=date,id'),
    ]);
  } catch (err) {
    if (err instanceof GoogleError) return { status: 'error', error: err };
    throw err;
  }
  const parsed = parseSheetValues(values);
  if (parsed.missingHeaders.length > 0) return { status: 'missing_headers', missingHeaders: parsed.missingHeaders };
  const appDays = rows.map((r) => ({ date: r.date, customerName: r.projects?.customers?.name ?? '', minutes: r.minutes }));
  return { status: 'ok', ...compareDiary(parsed, appDays) };
}
