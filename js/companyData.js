// Bolagets flikar från Drive: Saldo, Skatt och Bolagskalender, lästa direkt varje gång. Inget sparas mellan anropen.
// Tolkning görs i core/companyMoney.js och core/companyCalendar.js.
import { parseBalanceSheet, parseTaxSheet } from './core/companyMoney.js';
import { parseCalendarSheet } from './core/companyCalendar.js';
import { parseGoalsSheet } from './core/forecast.js';
import { parseAssignmentsSheet } from './core/assignments.js';
import { driveIds } from './expenseData.js';
import { GoogleError } from './google.js';

export const BALANCE_TAB = 'Saldo';
export const TAX_TAB = 'Skatt';
export const CALENDAR_TAB = 'Bolagskalender';
export const GOALS_TAB = 'Mål';
export const ASSIGNMENTS_TAB = 'Uppdrag';

// Gemensam kontroll av inställningar och anslutning. Bara kalkylarket behövs, inte kvittomappen.
// Ger ett läge att returnera, eller { sheetId } när det är fritt fram.
async function prepare(api, google) {
  const { sheetId } = await driveIds(api);
  const missing = [sheetId ? null : 'sheet', google.isConfigured() ? null : 'google'].filter(Boolean);
  if (missing.length > 0) return { state: { status: 'not_configured', missing } };
  if (!google.isConnected()) return { state: { status: 'not_connected' } };
  return { sheetId };
}

// Läser flikarna parallellt. Första felet i ordning vinner; GoogleError('missing_tab') blir flikens eget läge,
// andra GoogleError blir 'error' och allt annat kastas vidare.
async function readTabs(google, sheetId, tabs) {
  const settled = await Promise.allSettled(tabs.map((tab) => google.readSheet(sheetId, tab)));
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    if (result.status === 'fulfilled') continue;
    const err = result.reason;
    if (!(err instanceof GoogleError)) throw err;
    if (err.code === 'missing_tab') return { state: { status: 'missing_tab', tab: tabs[i] } };
    return { state: { status: 'error', error: err } };
  }
  return { values: settled.map((r) => r.value) };
}

const missingHeadersState = (tab, parsed) => ({ status: 'missing_headers', tab, missingHeaders: parsed.missingHeaders });

/**
 * Läser Saldo och Skatt. Saknas båda flikarna rapporteras Saldo.
 * @returns {Promise<
 *   { status: 'ok', balance: { rows: object[], problems: object[] }, tax: { rows: object[], problems: object[] } }
 *   | { status: 'not_configured', missing: ('sheet'|'google')[] }
 *   | { status: 'not_connected' }
 *   | { status: 'missing_tab', tab: string }
 *   | { status: 'missing_headers', tab: string, missingHeaders: string[] }
 *   | { status: 'error', error: GoogleError }>}
 */
export async function loadMoneyTabs(api, google, today) {
  const ready = await prepare(api, google);
  if (ready.state) return ready.state;
  const read = await readTabs(google, ready.sheetId, [BALANCE_TAB, TAX_TAB]);
  if (read.state) return read.state;
  const balance = parseBalanceSheet(read.values[0], today);
  if (balance.missingHeaders.length > 0) return missingHeadersState(BALANCE_TAB, balance);
  const tax = parseTaxSheet(read.values[1]);
  if (tax.missingHeaders.length > 0) return missingHeadersState(TAX_TAB, tax);
  return {
    status: 'ok',
    balance: { rows: balance.rows, problems: balance.problems },
    tax: { rows: tax.rows, problems: tax.problems },
  };
}

/** Läser Bolagskalender. Samma lägen som loadMoneyTabs, där ok är { status: 'ok', rows, problems }. */
export async function loadCalendar(api, google) {
  const ready = await prepare(api, google);
  if (ready.state) return ready.state;
  const read = await readTabs(google, ready.sheetId, [CALENDAR_TAB]);
  if (read.state) return read.state;
  const parsed = parseCalendarSheet(read.values[0]);
  if (parsed.missingHeaders.length > 0) return missingHeadersState(CALENDAR_TAB, parsed);
  return { status: 'ok', rows: parsed.rows, problems: parsed.problems };
}

/** Läser Mål. Samma lägen som loadCalendar, där ok är { status: 'ok', rows, problems }. */
export async function loadGoals(api, google) {
  const ready = await prepare(api, google);
  if (ready.state) return ready.state;
  const read = await readTabs(google, ready.sheetId, [GOALS_TAB]);
  if (read.state) return read.state;
  const parsed = parseGoalsSheet(read.values[0]);
  if (parsed.missingHeaders.length > 0) return missingHeadersState(GOALS_TAB, parsed);
  return { status: 'ok', rows: parsed.rows, problems: parsed.problems };
}

/** Läser Uppdrag. Samma lägen som loadCalendar, där ok är { status: 'ok', rows, problems }. */
export async function loadAssignments(api, google) {
  const ready = await prepare(api, google);
  if (ready.state) return ready.state;
  const read = await readTabs(google, ready.sheetId, [ASSIGNMENTS_TAB]);
  if (read.state) return read.state;
  const parsed = parseAssignmentsSheet(read.values[0]);
  if (parsed.missingHeaders.length > 0) return missingHeadersState(ASSIGNMENTS_TAB, parsed);
  return { status: 'ok', rows: parsed.rows, problems: parsed.problems };
}
