// Spara i Drive: fakturornas PDF:er och säkerhetskopian läggs som nya filer i ägarens mappar. Inget i Drive ändras
// eller tas bort; en rad i invoice_drive_files visar vilka fakturor som redan är sparade.
import { ApiError, MESSAGES } from './api.js';
import { GoogleError } from './google.js';
import { BACKUP_TABLES, buildBackup, backupFileName } from './core/backup.js';
import { ensurePdf, pdfFileName, PDF_BUCKET } from './invoiceData.js';
import { renderPdf } from './pdf/browser.js';

/** Drive tar emot uppladdningar upp till 5 MB i ett anrop (se createFile). */
const MAX_BACKUP_BYTES = 5_242_880;
// Stabil sortering för sidhämtningen; company_settings saknar id.
const ORDER = { company_settings: 'owner_id', invoice_drive_files: 'invoice_id' };
/** Fakturorna läses ur vyn invoice_list: is_credit_note finns bara där (testas mot databasen i tests/db/drive_spara.test.js). */
export const INVOICE_SOURCE = 'invoice_list';
export const INVOICE_COLUMNS = 'id,number,status,is_credit_note';

/** Databasfilen 04 har inte körts: kolumnen eller tabellen finns inte (PostgREST 404 eller Postgres 42703/42P01). */
function isMissingSchema(err) {
  return err instanceof ApiError
    && (err.status === 404 || ['42703', '42P01', 'PGRST204', 'PGRST205'].includes(err.code));
}

/**
 * Mapparna och API-nyckeln från company_settings, eller null när kolumnerna saknas (databasfilen 04 har inte körts).
 * Ett värde som saknas är null. Andra fel (t.ex. nätfel) kastas vidare.
 */
export async function readDriveTargets(api) {
  let row;
  try {
    [row] = await api.select('company_settings',
      'select=invoices_folder_id,invoices_folder_name,backups_folder_id,backups_folder_name,google_api_key');
  } catch (err) {
    if (!isMissingSchema(err)) throw err;
    console.error('Drive-inställningarna saknas i databasen (04 är inte körd)', err);
    return null;
  }
  return {
    invoicesFolderId: row?.invoices_folder_id ?? null,
    invoicesFolderName: row?.invoices_folder_name ?? null,
    backupsFolderId: row?.backups_folder_id ?? null,
    backupsFolderName: row?.backups_folder_name ?? null,
    apiKey: row?.google_api_key ?? null,
  };
}

/** Utfärdade fakturor (inte utkast) utan rad i invoice_drive_files, sorterade på nummer. */
export async function missingInvoices(api) {
  const [invoices, saved] = await Promise.all([
    api.selectAll(INVOICE_SOURCE, `select=${INVOICE_COLUMNS}&status=neq.draft&order=number`),
    api.selectAll('invoice_drive_files', 'select=invoice_id&order=invoice_id'),
  ]);
  const done = new Set(saved.map((r) => r.invoice_id));
  return invoices.filter((inv) => !done.has(inv.id));
}

/** Den sparade PDF:ens byte via en signerad adress som gäller en minut. */
export async function fetchStoredPdf(api, path, fetchFn = globalThis.fetch) {
  const url = await api.signedUrl(PDF_BUCKET, path, 60);
  let response;
  try {
    response = await fetchFn(url);
  } catch {
    throw new ApiError(MESSAGES.network);
  }
  if (!response.ok) throw new ApiError(MESSAGES.generic, { status: response.status });
  return new Uint8Array(await response.arrayBuffer());
}

/** Laddar upp fakturans PDF (skapas först om den saknas) och skriver raden i invoice_drive_files när det lyckats. */
export async function saveInvoiceToDrive(api, google, invoiceId, folderId, { render = renderPdf, fetch = globalThis.fetch } = {}) {
  const path = await ensurePdf(api, { id: invoiceId }, render);
  const [inv] = await api.select(INVOICE_SOURCE, `select=${INVOICE_COLUMNS}&id=eq.${invoiceId}`);
  const bytes = await fetchStoredPdf(api, path, fetch);
  const file = await google.createFile(folderId, { name: pdfFileName(inv), mimeType: 'application/pdf', bytes });
  await api.insert('invoice_drive_files', { invoice_id: invoiceId, drive_file_id: file.id, folder_id: folderId });
}

/** Sparar alla fakturor som saknas, en i taget. Första felet kastas; det som redan är sparat ligger kvar. Svarar med antalet. */
export async function syncInvoices(api, google, folderId, deps) {
  let saved = 0;
  for (const inv of await missingInvoices(api)) {
    try {
      await saveInvoiceToDrive(api, google, inv.id, folderId, deps);
    } catch (err) {
      // Namnger fakturan, så att ägaren ser vilken som stoppar synken.
      const reason = err instanceof ApiError || err instanceof GoogleError ? err.message : MESSAGES.generic;
      if (!(err instanceof ApiError || err instanceof GoogleError)) console.error(err);
      throw new ApiError(`${inv.is_credit_note ? 'Kreditfaktura' : 'Faktura'} ${inv.number} kunde inte sparas i Drive: ${reason}`,
        { status: err.status ?? 0, code: err.code ?? null });
    }
    saved += 1;
  }
  return saved;
}

/** Hela databasen som JSON-text; samma innehåll för nedladdning och Drive. Misslyckas något anrop kastas felet. */
export async function backupJson(api, nowIso) {
  const tables = {};
  for (const name of BACKUP_TABLES) {
    try {
      tables[name] = await api.selectAll(name, `select=*&order=${ORDER[name] ?? 'id'}`);
    } catch (err) {
      // Före 04 finns invoice_drive_files inte; kopian av allt annat ska ändå gå att ta.
      if (name === 'invoice_drive_files' && isMissingSchema(err)) continue;
      throw err;
    }
  }
  return JSON.stringify(buildBackup(tables, nowIso), null, 2);
}

/**
 * Laddar upp säkerhetskopian och sparar datumet. För stor kopia kastar GoogleError('too_large') utan uppladdning.
 * Misslyckas bara datumet (filen ligger redan i Drive) svaras { nowIso, saveError } i stället för att kasta.
 */
export async function saveBackupToDrive(api, google, folderId, today) {
  const nowIso = new Date().toISOString();
  const json = await backupJson(api, nowIso);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAX_BACKUP_BYTES) throw new GoogleError('too_large');
  await google.createFile(folderId, { name: backupFileName(today), mimeType: 'application/json', bytes });
  try {
    await api.upsert('company_settings', { last_backup_at: nowIso });
  } catch (err) {
    return { nowIso, saveError: err };
  }
  return { nowIso };
}
