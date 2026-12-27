// Fakturans PDF i webbläsaren: typsnitten hämtas en gång och pdf-lib och fontkit kommer från vendor/ (index.html).
import { ApiError, MESSAGES } from '../api.js';
import { renderInvoicePdf, FONT_FILES } from './render.js';
import { renderSummaryPdf } from './summary.js';

let fontsLoading = null;

/** Typsnitten hämtas en gång per sidvisning. Misslyckas hämtningen görs ett nytt försök nästa gång. */
function loadFonts() {
  fontsLoading ??= Promise.all(Object.entries(FONT_FILES).map(async ([key, path]) => {
    let response;
    try {
      response = await fetch(path);
    } catch {
      throw new ApiError(MESSAGES.network);
    }
    if (!response.ok) throw new Error(`Typsnittet ${path} kunde inte hämtas (${response.status}).`);
    return [key, new Uint8Array(await response.arrayBuffer())];
  })).then(Object.fromEntries, (err) => {
    fontsLoading = null;
    throw err;
  });
  return fontsLoading;
}

async function loadDeps() {
  const { PDFLib, fontkit } = window;
  if (!PDFLib || !fontkit) throw new Error('pdf-lib eller fontkit är inte laddat.');
  return { PDFLib, fontkit, fonts: await loadFonts() };
}

/** Fakturans PDF med pdf-lib och fontkit från vendor/ (index.html). */
export const renderPdf = async (doc) => renderInvoicePdf(doc, await loadDeps());

/** Sammanfattningen i underlaget till redovisningskonsulten. */
export const renderSummary = async (doc) => renderSummaryPdf(doc, await loadDeps());
