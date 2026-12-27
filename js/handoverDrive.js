// Underlaget till redovisningskonsulten: läser det som behövs och sparar det som en ny mapp i Drive. Kvittona kopieras inte (appen
// får bara läsa deras namn), utan Kostnader.csv länkar till dem.
import { ApiError, MESSAGES } from './api.js';
import { GoogleError } from './google.js';
import { handoverCsvFiles, handoverFolderName, summaryDocument } from './core/handover.js';
import { ensurePdf, pdfFileName } from './invoiceData.js';
import { fetchStoredPdf } from './driveSave.js';
import { renderPdf, renderSummary as renderSummaryInBrowser } from './pdf/browser.js';

const PDF = 'application/pdf';
const DRIVE_TEXT = {
  folder_missing: 'Mappen hittades inte i Drive. Välj en annan mapp.',
};

/** message är en svensk mening att visa. folderId är mappen som inte blev komplett, eller null när inget skapades. cause är felet under. */
export class HandoverError extends Error {
  constructor(message, folderId, cause) {
    super(message, { cause });
    this.name = 'HandoverError';
    this.folderId = folderId;
  }
}

function reasonText(err) {
  if (err instanceof GoogleError) return DRIVE_TEXT[err.code] ?? err.message;
  if (err instanceof ApiError) return err.message;
  console.error(err);
  return MESSAGES.generic;
}

/**
 * Skapar mappen med Sammanfattning.pdf, tre CSV-filer och fakturornas PDF:er i undermappen Fakturor. Allt hämtas och ritas innan
 * något skapas i Drive, så att bara ett fel hos Drive kan ge en halv mapp. Kastar HandoverError.
 * onProgress(klara, totalt) anropas efter varje sparad fil.
 * @returns {Promise<{ folderId: string, name: string, files: number }>}
 */
export async function saveHandover(api, google, { parentId, handover, company, onProgress = () => {} }, {
  render = renderPdf, renderSummary = renderSummaryInBrowser, fetch = globalThis.fetch, now = () => new Date(),
} = {}) {
  const pdfs = [];
  for (const inv of handover.invoices) {
    try {
      const bytes = await fetchStoredPdf(api, await ensurePdf(api, inv, render), fetch);
      pdfs.push({ name: pdfFileName(inv), mimeType: PDF, bytes });
    } catch (err) {
      const label = `${inv.is_credit_note ? 'Kreditfaktura' : 'Faktura'} ${inv.number}`;
      throw new HandoverError(`${label} kunde inte hämtas: ${reasonText(err)}`, null, err);
    }
  }
  let documents;
  try {
    documents = [
      { name: 'Sammanfattning.pdf', mimeType: PDF, bytes: await renderSummary(summaryDocument(handover, company)) },
      ...handoverCsvFiles(handover).map(({ name, mimeType, text }) => ({ name, mimeType, bytes: new TextEncoder().encode(text) })),
    ];
  } catch (err) {
    throw new HandoverError(reasonText(err), null, err);
  }

  const total = documents.length + pdfs.length;
  const name = handoverFolderName(handover.period, now());
  let folderId = null;
  let saved = 0;
  const saveAll = async (target, files) => {
    for (const file of files) {
      await google.createFile(target, file);
      saved += 1;
      onProgress(saved, total);
    }
  };
  try {
    folderId = (await google.createFolder(parentId, name)).id;
    await saveAll(folderId, documents);
    if (pdfs.length > 0) await saveAll((await google.createFolder(folderId, 'Fakturor')).id, pdfs);
  } catch (err) {
    const reason = reasonText(err);
    throw new HandoverError(folderId === null ? reason : `Underlaget blev inte komplett: ${saved} av ${total} filer sparades. ${reason}`,
      folderId, err);
  }
  return { folderId, name, files: total };
}
