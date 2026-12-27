import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_TABLES, buildBackup, backupFileName, backupDue, localDateOf } from '../../js/core/backup.js';

test('BACKUP_TABLES', () => {
  assert.deepEqual(BACKUP_TABLES, ['company_settings', 'customers', 'projects', 'import_batches', 'time_entries',
    'invoices', 'invoice_lines', 'invoice_specification', 'invoice_drive_files', 'company_tasks']);
});

test('buildBackup', () => {
  const tables = { customers: [{ id: 1 }] };
  assert.deepEqual(buildBackup(tables, '2026-12-03T10:00:00.000Z'),
    { format: 'zbstn-backup', version: 1, created_at: '2026-12-03T10:00:00.000Z', tables });
});

test('backupFileName', () => {
  assert.equal(backupFileName('2026-12-03'), 'zbstn-sakerhetskopia-2026-12-03.json');
});

test('backupDue', () => {
  assert.equal(backupDue(null, '2026-12-03'), true);
  assert.equal(backupDue('2026-11-03T10:00:00Z', '2026-12-03'), false); // 30 dagar
  assert.equal(backupDue('2026-11-02T10:00:00Z', '2026-12-03'), true); // 31 dagar
  assert.equal(backupDue('2026-12-03T10:00:00Z', '2026-12-03'), false);
});

test('backupDue räknar på det lokala datumet, inte UTC-datumet', () => {
  // 23:30 UTC är 00:30 den 3 november i Europe/Stockholm: 30 dagar till 2026-12-03, alltså inte försenad.
  assert.equal(process.env.TZ, 'Europe/Stockholm');
  assert.equal(localDateOf('2026-11-02T23:30:00Z'), '2026-11-03');
  assert.equal(backupDue('2026-11-02T23:30:00Z', '2026-12-03'), false);
  assert.equal(backupDue('2026-11-02T23:30:00Z', '2026-12-04'), true);
});
