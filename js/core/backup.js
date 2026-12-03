// Säkerhetskopia: vilka tabeller som ingår, filens innehåll och namn, och när en ny kopia bör tas.
import { todayIso, parseIsoDate, addDays } from './format.js';

/** Task 12 lägger till fakturatabellerna. */
export const BACKUP_TABLES = ['company_settings', 'customers', 'projects', 'import_batches', 'time_entries'];

const DUE_AFTER_DAYS = 30;

export function buildBackup(tablesData, nowIso) {
  return { format: 'zbstn-backup', version: 1, created_at: nowIso, tables: tablesData };
}

export function backupFileName(todayIsoDate) {
  return `zbstn-sakerhetskopia-${todayIsoDate}.json`;
}

/** Det lokala datumet (webbläsarens tidszon) för en tidsstämpel, som ÅÅÅÅ-MM-DD. */
export function localDateOf(timestamp) {
  return todayIso(new Date(timestamp));
}

/** True när kopia saknas eller när det gått mer än 30 dagar (31 eller fler) mellan lokalt kopieringsdatum och idag. */
export function backupDue(lastBackupAt, today) {
  if (!lastBackupAt) return true;
  const backupDate = parseIsoDate(localDateOf(lastBackupAt));
  if (!backupDate) return true;
  return today >= addDays(backupDate, DUE_AFTER_DAYS + 1);
}
