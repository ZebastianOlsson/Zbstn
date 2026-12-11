import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readDriveTargets, missingInvoices, saveInvoiceToDrive, syncInvoices, saveBackupToDrive, backupJson,
} from '../../js/driveSave.js';
import { GoogleError } from '../../js/google.js';
import { ApiError } from '../../js/api.js';

const PDF = new Uint8Array([37, 80, 68, 70]);
const FILE_ID = 'F1le_Id-0123456789';
const FOLDER_ID = 'Fold3r_Id-0123456789';

const INVOICES = {
  1: { id: 1, number: 7, status: 'issued', is_credit_note: false },
  2: { id: 2, number: 6, status: 'paid', is_credit_note: false },
  3: { id: 3, number: 8, status: 'issued', is_credit_note: true },
  4: { id: 4, number: null, status: 'draft', is_credit_note: false },
};

/** En påhittad api som spelar in skrivande anrop. saved = id:n som redan har en rad i invoice_drive_files. */
function fakeApi({ saved = [], tables = {}, failSelect = false, selectAllError = {} } = {}) {
  const calls = [];
  return {
    calls,
    session: () => ({ userId: 'user-1' }),
    async select(table, query) {
      if (failSelect) throw failSelect === true ? new ApiError('fel', { status: 400, code: '42703' }) : failSelect;
      if (table === 'invoice_drive_files') return saved.map((invoice_id) => ({ invoice_id }));
      // Som i databasen: is_credit_note finns bara i vyn invoice_list, inte i tabellen invoices.
      if (table === 'invoices' && query.includes('is_credit_note')) {
        throw new ApiError('fel', { status: 400, code: '42703' });
      }
      if (table === 'invoice_list') {
        const m = /id=eq\.(\d+)/.exec(query);
        if (m) {
          const inv = INVOICES[m[1]];
          return [{ ...inv, pdf_path: `user-1/faktura-${inv.number}.pdf`, invoice_date: '2026-12-01' }];
        }
        calls.push(['select', table, query]);
        return Object.values(INVOICES).filter((i) => i.status !== 'draft').sort((a, b) => a.number - b.number);
      }
      if (table === 'company_settings' && failSelect === false && tables.settingsRow) return [tables.settingsRow];
      return [];
    },
    async selectAll(table, query) {
      if (selectAllError[table]) throw selectAllError[table];
      if (table === 'invoice_list' || table === 'invoice_drive_files') return this.select(table, query);
      return tables[table] ?? [];
    },
    async signedUrl(bucket, path, seconds) { calls.push(['signedUrl', bucket, path, seconds]); return `https://example.test/${path}`; },
    async insert(table, row) { calls.push(['insert', table, row]); return [row]; },
    async upsert(table, row) { calls.push(['upsert', table, row]); return [row]; },
  };
}

function fakeGoogle({ failOn = [] } = {}) {
  const calls = [];
  return {
    calls,
    async createFile(folderId, file) {
      if (failOn.includes(file.name)) throw new GoogleError('folder_missing');
      calls.push([folderId, file]);
      return { id: FILE_ID };
    },
  };
}

const fakeFetch = async () => ({ ok: true, arrayBuffer: async () => PDF.buffer });
const deps = { render: async () => PDF, fetch: fakeFetch };

test('missingInvoices: utkast och redan sparade räknas inte', async () => {
  const api = fakeApi({ saved: [2] });
  const rows = await missingInvoices(api);
  assert.deepEqual(rows.map((r) => r.id), [1, 3]);
  assert.deepEqual(api.calls[0], ['select', 'invoice_list', 'select=id,number,status,is_credit_note&status=neq.draft&order=number']);
});

test('saveInvoiceToDrive: rätt namn och rad', async () => {
  const api = fakeApi();
  const google = fakeGoogle();
  await saveInvoiceToDrive(api, google, 1, FOLDER_ID, deps);
  await saveInvoiceToDrive(api, google, 3, FOLDER_ID, deps);
  assert.deepEqual(google.calls.map(([, f]) => f.name), ['Faktura-7.pdf', 'Kreditfaktura-8.pdf']);
  assert.equal(google.calls[0][0], FOLDER_ID);
  assert.equal(google.calls[0][1].mimeType, 'application/pdf');
  assert.deepEqual([...google.calls[0][1].bytes], [...PDF]);
  assert.deepEqual(api.calls.filter(([k]) => k === 'insert')[0],
    ['insert', 'invoice_drive_files', { invoice_id: 1, drive_file_id: FILE_ID, folder_id: FOLDER_ID }]);
  assert.deepEqual(api.calls.find(([k]) => k === 'signedUrl'), ['signedUrl', 'fakturor', 'user-1/faktura-7.pdf', 60]);
});

test('saveInvoiceToDrive: ingen rad när uppladdningen misslyckas', async () => {
  const api = fakeApi();
  const google = fakeGoogle({ failOn: ['Faktura-7.pdf'] });
  await assert.rejects(saveInvoiceToDrive(api, google, 1, FOLDER_ID, deps), { code: 'folder_missing' });
  assert.equal(api.calls.filter(([k]) => k === 'insert').length, 0);
});

test('syncInvoices: stoppar vid första felet och behåller det sparade', async () => {
  const api = fakeApi();
  const google = fakeGoogle({ failOn: ['Faktura-7.pdf'] });
  // Ordning efter nummer: 6 (id 2), 7 (id 1, fel), 8 (id 3).
  await assert.rejects(syncInvoices(api, google, FOLDER_ID, deps), {
    code: 'folder_missing',
    message: 'Faktura 7 kunde inte sparas i Drive: Mappen hittades inte i Drive. Välj mappen igen i Inställningar.',
  });
  assert.equal(api.calls.filter(([k]) => k === 'insert').length, 1);
  assert.deepEqual(google.calls.map(([, f]) => f.name), ['Faktura-6.pdf']);
});

test('syncInvoices: svarar med antalet sparade', async () => {
  const api = fakeApi({ saved: [2] });
  const google = fakeGoogle();
  assert.equal(await syncInvoices(api, google, FOLDER_ID, deps), 2);
});

test('saveBackupToDrive: för stor kopia laddas inte upp', async () => {
  const api = fakeApi({ tables: { customers: [{ id: 1, name: 'x'.repeat(5_300_000) }] } });
  const google = fakeGoogle();
  await assert.rejects(saveBackupToDrive(api, google, FOLDER_ID, '2026-12-10'), { code: 'too_large' });
  assert.equal(google.calls.length, 0);
  assert.equal(api.calls.filter(([k]) => k === 'upsert').length, 0);
});

test('saveBackupToDrive: sparar och sätter datumet', async () => {
  const api = fakeApi();
  const google = fakeGoogle();
  const { nowIso } = await saveBackupToDrive(api, google, FOLDER_ID, '2026-12-10');
  assert.equal(google.calls[0][1].name, 'zbstn-sakerhetskopia-2026-12-10.json');
  assert.equal(google.calls[0][1].mimeType, 'application/json');
  assert.deepEqual(api.calls.filter(([k]) => k === 'upsert'), [['upsert', 'company_settings', { last_backup_at: nowIso }]]);
});

test('saveBackupToDrive: misslyckas datumet efter uppladdningen svaras saveError i stället för att kasta', async () => {
  const api = fakeApi();
  const failure = new Error('x');
  api.upsert = async () => { throw failure; };
  const google = fakeGoogle();
  const result = await saveBackupToDrive(api, google, FOLDER_ID, '2026-12-10');
  assert.equal(google.calls.length, 1);
  assert.equal(result.saveError, failure);
  assert.equal(typeof result.nowIso, 'string');
});

test('backupJson: samma innehåll som nedladdningen', async () => {
  const api = fakeApi({ tables: { customers: [{ id: 1 }] } });
  const parsed = JSON.parse(await backupJson(api, '2026-12-10T10:00:00.000Z'));
  assert.equal(parsed.format, 'zbstn-backup');
  assert.equal(parsed.created_at, '2026-12-10T10:00:00.000Z');
  assert.deepEqual(parsed.tables.customers, [{ id: 1 }]);
});

test('readDriveTargets: null när kolumnerna saknas', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await readDriveTargets(fakeApi({ failSelect: true })), null);
  } finally {
    console.error = original;
  }
});

test('readDriveTargets: andra fel än saknad kolumn kastas vidare', async () => {
  const network = new ApiError('Nätverket svarar inte.');
  await assert.rejects(readDriveTargets(fakeApi({ failSelect: network })), (err) => err === network);
  const server = new ApiError('fel', { status: 500, code: null });
  await assert.rejects(readDriveTargets(fakeApi({ failSelect: server })), (err) => err === server);
});

test('backupJson: invoice_drive_files hoppas över när tabellen saknas, andra fel kastas', async () => {
  const missing = new ApiError('fel', { status: 404, code: 'PGRST205' });
  const parsed = JSON.parse(await backupJson(fakeApi({ tables: { customers: [{ id: 1 }] }, selectAllError: { invoice_drive_files: missing } }), 'x'));
  assert.deepEqual(parsed.tables.customers, [{ id: 1 }]);
  assert.equal('invoice_drive_files' in parsed.tables, false);
  const other = new ApiError('Nätverket svarar inte.');
  await assert.rejects(backupJson(fakeApi({ selectAllError: { invoice_drive_files: other } }), 'x'), (err) => err === other);
  await assert.rejects(backupJson(fakeApi({ selectAllError: { customers: missing } }), 'x'), (err) => err === missing);
});

test('readDriveTargets: saknade värden blir null', async () => {
  const api = fakeApi({ tables: { settingsRow: { invoices_folder_id: FOLDER_ID, invoices_folder_name: 'Fakturor' } } });
  assert.deepEqual(await readDriveTargets(api), {
    invoicesFolderId: FOLDER_ID, invoicesFolderName: 'Fakturor', backupsFolderId: null, backupsFolderName: null, apiKey: null,
  });
});
