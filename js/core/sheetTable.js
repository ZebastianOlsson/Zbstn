// Läser en flik i kalkylarket som en tabell med rubriker på första raden.
import { parseIsoDate, serialDateToIso } from './format.js';

const isBlank = (cell) => cell === undefined || cell === null || (typeof cell === 'string' && cell.trim() === '');
const headerKey = (name) => String(name).trim().normalize('NFC').toLowerCase();

// Datumtal (Sheets) eller text ÅÅÅÅ-MM-DD till ÅÅÅÅ-MM-DD, annars null.
export function parseSheetDate(cell) {
  if (typeof cell === 'number') {
    const iso = serialDateToIso(cell);
    return iso === null ? null : parseIsoDate(iso);
  }
  return typeof cell === 'string' ? parseIsoDate(cell) : null;
}

// row är arkets radnummer (rubriken är rad 1). Tomma rader hoppas över.
export function readTable(values, requiredHeaders) {
  const header = Array.isArray(values?.[0]) ? values[0] : [];
  const column = new Map();
  header.forEach((cell, index) => {
    const key = isBlank(cell) ? '' : headerKey(cell);
    if (key && !column.has(key)) column.set(key, index);
  });
  const missingHeaders = requiredHeaders.filter((name) => !column.has(headerKey(name)));
  if (missingHeaders.length > 0) return { missingHeaders, lines: [] };

  const lines = [];
  for (let i = 1; i < (values?.length ?? 0); i += 1) {
    const line = Array.isArray(values[i]) ? values[i] : [];
    // En tom kryssruta är false. En rad med bara tomma kryssrutor räknas som tom.
    if (line.every((c) => isBlank(c) || c === false)) continue;
    const cell = (name) => line[column.get(headerKey(name))];
    lines.push({ row: i + 1, cell, isEmpty: (name) => isBlank(cell(name)) });
  }
  return { missingHeaders, lines };
}
