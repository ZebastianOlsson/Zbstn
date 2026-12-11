// 04_drive_spara.sql: mappar, namn och API-nyckel i company_settings, och tabellen invoice_drive_files.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';
import { INVOICE_SOURCE, INVOICE_COLUMNS } from '../../js/driveSave.js';

let db;
before(async () => { db = await freshDb({ today: '2026-12-31' }); });
after(async () => { await db?.drop(); });
beforeEach(async () => {
  await db.admin.query(`truncate invoice_drive_files, invoice_specification, invoice_lines, invoices, time_entries,
    projects, customers, company_settings restart identity cascade`);
});

const A = () => db.as(USER_A);
const B = () => db.as(USER_B);
const INVOICES = 'Fold3r_Id-0123456789';
const BACKUPS = 'AbC_123-xyzAbC_123-xyz';
const KEY = 'AIzaTEST_fake-key_0123456789';
const FILE = 'F1le_Id-0123456789';
const denied = { code: '42501' };
const check = { code: '23514' };

const COLUMNS = 'invoices_folder_id, backups_folder_id, invoices_folder_name, backups_folder_name, google_api_key';
const saveSettings = (s, column, value) => s.q(
  `insert into company_settings (${column}) values ($1)
   on conflict (owner_id) do update set ${column} = excluded.${column}`, [value]);

// En utfärdad faktura (eller ett utkast) för användaren, med påhittade värden.
let seq = 0;
async function invoiceFor(s, { issue = true } = {}) {
  await s.q(`insert into company_settings (name, org_number, vat_number, address, seat, f_tax_approved, bank_name,
      clearing_number, account_number) values ('Exempelbolaget AB', '000000-0000', 'SE000000000001',
      'Exempelgatan 1', 'Exempelstad', true, 'Exempelbanken', '1234', '0000000')
    on conflict (owner_id) do update set name = excluded.name, org_number = excluded.org_number,
      vat_number = excluded.vat_number, address = excluded.address, seat = excluded.seat,
      f_tax_approved = excluded.f_tax_approved, bank_name = excluded.bank_name,
      clearing_number = excluded.clearing_number, account_number = excluded.account_number`);
  const [c] = await s.q(`insert into customers (name, hourly_rate_ore, address) values ($1, 100000, 'Kundvägen 2')
    returning id`, [`Kund ${++seq} AB`]);
  const [p] = await s.q('select id from projects where customer_id = $1', [c.id]);
  const [e] = await s.q(`insert into time_entries (date, project_id, minutes, notes)
    values ('2026-11-03', $1, 60, '- Planering') returning id`, [p.id]);
  const [d] = await s.q(`select public.create_draft(p_customer_id => $1, p_from => '2026-11-01'::date,
    p_to => '2026-11-30'::date, p_entry_ids => array[$2]::bigint[]) as id`, [c.id, e.id]);
  if (issue) {
    await s.q("select public.issue_invoice(p_invoice_id => $1, p_invoice_date => '2026-12-05'::date, p_due_date => '2027-01-04'::date)", [d.id]);
  }
  return d.id;
}

const register = (s, invoiceId, fileId = FILE, folderId = INVOICES) => s.q(
  'insert into invoice_drive_files (invoice_id, drive_file_id, folder_id) values ($1, $2, $3) returning invoice_id',
  [invoiceId, fileId, folderId]);

test('04: mappar, namn och nyckel sparas och läses av ägaren', async () => {
  await saveSettings(A(), 'invoices_folder_id', INVOICES);
  await A().q(`update company_settings set backups_folder_id = $1, invoices_folder_name = 'Fakturor',
    backups_folder_name = 'Kopior', google_api_key = $2`, [BACKUPS, KEY]);
  assert.deepEqual(await A().q(`select ${COLUMNS} from company_settings`), [{
    invoices_folder_id: INVOICES, backups_folder_id: BACKUPS, invoices_folder_name: 'Fakturor',
    backups_folder_name: 'Kopior', google_api_key: KEY,
  }]);
  await A().q(`update company_settings set invoices_folder_id = null, backups_folder_id = null,
    invoices_folder_name = null, backups_folder_name = null, google_api_key = null`);
  assert.deepEqual(Object.values((await A().q(`select ${COLUMNS} from company_settings`))[0]), [null, null, null, null, null]);
});

test('04: fel format nekas', async () => {
  await assert.rejects(saveSettings(A(), 'google_api_key', 'kort'), check);
  await assert.rejects(saveSettings(A(), 'google_api_key', 'a b'.repeat(10)), check);
  await assert.rejects(saveSettings(A(), 'invoices_folder_name', 'x'.repeat(201)), check);
  await assert.rejects(saveSettings(A(), 'invoices_folder_name', ''), check);
  await assert.rejects(saveSettings(A(), 'backups_folder_id', 'a/b c'), check);
  assert.deepEqual(await A().q('select 1 from company_settings'), []);
  await saveSettings(A(), 'invoices_folder_name', 'x'.repeat(200));
});

test('04: B ser inte A:s rader', async () => {
  await saveSettings(A(), 'google_api_key', KEY);
  const id = await invoiceFor(A());
  await register(A(), id);
  assert.deepEqual(await B().q('select google_api_key from company_settings'), []);
  assert.deepEqual(await B().q('select * from invoice_drive_files'), []);
  assert.equal((await A().q('select * from invoice_drive_files')).length, 1);
  await assert.rejects(db.as(null).q('select * from invoice_drive_files'), denied);
  await assert.rejects(db.as(null).q('select google_api_key from company_settings'), denied);
});

test('04: ägaren kan registrera en utfärdad faktura en gång', async () => {
  const id = await invoiceFor(A());
  await register(A(), id);
  const [row] = await A().q('select invoice_id, owner_id, drive_file_id, folder_id, saved_at from invoice_drive_files');
  assert.equal(row.invoice_id, id);
  assert.equal(row.owner_id, USER_A);
  assert.equal(row.drive_file_id, FILE);
  assert.equal(row.folder_id, INVOICES);
  assert.ok(row.saved_at instanceof Date);
  await assert.rejects(register(A(), id, 'Annan_F1le-0123456789'), { code: '23505' });
});

test('04: fel format på id nekas i tabellen', async () => {
  const id = await invoiceFor(A());
  await assert.rejects(register(A(), id, 'a/b c'), check);
  await assert.rejects(register(A(), id, FILE, 'kort'), check);
});

test('04: utkast och andras fakturor nekas', async () => {
  const draft = await invoiceFor(A(), { issue: false });
  await assert.rejects(register(A(), draft), denied);
  const issued = await invoiceFor(A());
  await assert.rejects(register(B(), issued), denied);
  assert.deepEqual(await db.admin.query('select * from invoice_drive_files').then((r) => r.rows), []);
  // Ett angivet annat owner_id godtas inte heller.
  await assert.rejects(A().q(
    'insert into invoice_drive_files (invoice_id, owner_id, drive_file_id, folder_id) values ($1, $2, $3, $4)',
    [issued, USER_B, FILE, INVOICES]), denied);
});

test('04: rader kan inte ändras eller tas bort', async () => {
  const id = await invoiceFor(A());
  await register(A(), id);
  await assert.rejects(A().q("update invoice_drive_files set drive_file_id = 'Annan_F1le-0123456789'"), denied);
  await assert.rejects(A().q('delete from invoice_drive_files'), denied);
  assert.equal((await A().q('select * from invoice_drive_files')).length, 1);
});

test('04: appens fråga efter fakturor fungerar mot databasen', async () => {
  const id = await invoiceFor(A());
  const rows = await A().q(`select ${INVOICE_COLUMNS} from ${INVOICE_SOURCE} where status <> 'draft' and id = $1`, [id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].is_credit_note, false);
});

test('04: filen tål att köras igen', async () => {
  await saveSettings(A(), 'google_api_key', KEY);
  const id = await invoiceFor(A());
  await register(A(), id);
  const state = async () => ({
    settings: await A().q(`select ${COLUMNS} from company_settings`),
    files: await A().q('select invoice_id, drive_file_id, folder_id from invoice_drive_files'),
    constraints: (await db.admin.query(`select conname from pg_constraint
      where conrelid in ('public.company_settings'::regclass, 'public.invoice_drive_files'::regclass) order by 1`)).rows,
    policies: (await db.admin.query(`select policyname from pg_policies where tablename = 'invoice_drive_files'
      order by 1`)).rows,
  });
  const before = await state();
  await db.apply('04_drive_spara.sql', '04_drive_spara.sql');
  assert.deepEqual(await state(), before);
  // 01 tar bort behörigheterna på kolumnerna; 01, 03 och 04 efter varandra ger tillbaka dem.
  await db.apply('01_grund.sql', '03_drive.sql', '04_drive_spara.sql');
  assert.deepEqual(await state(), before);
  await saveSettings(A(), 'google_api_key', 'Z'.repeat(20));
  await assert.rejects(A().q('delete from invoice_drive_files'), denied);
});
