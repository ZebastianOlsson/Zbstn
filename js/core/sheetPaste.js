// Inklistrade rader från kalkylarket (Google Sheets eller Excel, tabbseparerat) till samma form som parseDiary.
import { FLAG, newDayBuilder, buildDay, addNoteLine, newSection } from './diary.js';

const COLUMN_NAMES = ['datum', 'kund', 'timmar', 'anteckningar', 'status'];
// Utan rubrikrad gäller arkets ordning.
const DEFAULT_COLUMNS = Object.freeze({ datum: 0, kund: 1, timmar: 2, anteckningar: 3, status: 4 });
const ISO_LIKE = /^\d{4}-\d{1,2}-\d{1,2}$/;

/**
 * Tolkar tabbseparerad text som Google Sheets och Excel skriver den: en cell som börjar med " är citerad, "" är ett
 * citattecken och tabb och radbrytning inuti är innehåll. Rader slutar med CRLF, LF eller CR utanför citat. Ett citat
 * som aldrig avslutas ger resten av texten som en cell.
 * @returns {string[][]}
 */
export function parseTsv(text) {
  const src = text.replace(/^﻿+/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let i = 0;
  let atRowStart = true; // inget skrivet på raden än, för att inte göra en tom sista rad av en avslutande radbrytning
  let cellStart = true; // citattecken är bara en citering först i en cell
  const endCell = () => { row.push(cell); cell = ''; cellStart = true; };
  const endRow = () => { endCell(); rows.push(row); row = []; atRowStart = true; };

  while (i < src.length) {
    const c = src[i];
    if (c === '"' && cellStart) {
      // Citerad cell.
      atRowStart = false;
      cellStart = false;
      i++;
      for (; i < src.length; i++) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else { i++; break; }
        } else cell += src[i];
      }
      continue;
    }
    atRowStart = false;
    cellStart = false;
    if (c === '\t') endCell();
    else if (c === '\n') endRow();
    else if (c === '\r') { if (src[i + 1] === '\n') i++; endRow(); }
    else cell += c;
    i++;
  }
  if (!atRowStart) endRow();
  return rows;
}

const norm = (cell) => cell.trim().toLowerCase();

function headerColumns(row) {
  const columns = {};
  row.forEach((cell, index) => {
    const name = norm(cell);
    if (COLUMN_NAMES.includes(name) && !(name in columns)) columns[name] = index;
  });
  return Object.keys(columns).length > 0 ? columns : null;
}

const withoutTrailingEmpty = (row) => {
  let end = row.length;
  while (end > 0 && row[end - 1].trim() === '') end--;
  return row.slice(0, end);
};

// Raden har något i Datum, Kund, Timmar eller Anteckningar (samma regel som när tomma rader hoppas över).
const hasContent = (row, columns) => ['datum', 'kund', 'timmar', 'anteckningar']
  .some((name) => name in columns && (row[columns[name]] ?? '').trim() !== '');

/**
 * Första raden som räknas: en rubrikrad (minst två celler) eller en rad med innehåll i Datum, Kund, Timmar eller
 * Anteckningar. Rader som bara har värden i formelkolumner före dess hoppas över.
 * @returns {{index: number, header: Record<string, number>|null}|null}
 */
function findStart(rows) {
  for (let index = 0; index < rows.length; index++) {
    const cells = withoutTrailingEmpty(rows[index]);
    const header = cells.length >= 2 ? headerColumns(cells) : null;
    if (header || hasContent(rows[index], DEFAULT_COLUMNS)) return { index, header };
  }
  return null;
}

/** Första raden som räknas är en rubrikrad (minst två celler) eller en datumrad (minst tre celler). */
export function looksLikeSheetPaste(text) {
  const rows = parseTsv(text);
  const start = findStart(rows);
  if (!start) return false;
  const cells = withoutTrailingEmpty(rows[start.index]);
  return start.header !== null || (cells.length >= 3 && ISO_LIKE.test(cells[0].trim()));
}

/**
 * missingStatus: kolumnen Status finns inte i det inklistrade (ingen Status i rubrikraden, eller rader som inte
 * når kolumn E).
 * @returns {{sections: import('./diary.js').Section[], sheet: true, missingStatus: boolean}}
 */
export function parseSheetPaste(text) {
  const rows = parseTsv(text);
  const start = findStart(rows);
  const sections = [];
  if (!start) return { sections, sheet: true, missingStatus: false };

  const columns = start.header ?? DEFAULT_COLUMNS;
  const cellOf = (row, name) => (name in columns ? row[columns[name]] ?? '' : '');
  const byKey = new Map();
  const firstData = start.header ? start.index + 1 : start.index;
  const missingStatus = start.header
    ? !('status' in columns)
    : rows.slice(firstData).every((row) => row.length <= DEFAULT_COLUMNS.status);

  for (let r = firstData; r < rows.length; r++) {
    const row = rows[r];
    const dateText = cellOf(row, 'datum').trim();
    const customer = cellOf(row, 'kund').trim();
    const hoursText = cellOf(row, 'timmar').trim();
    const notes = cellOf(row, 'anteckningar');
    if ([dateText, customer, hoursText, notes].every((c) => c.trim() === '')) continue;

    const lineNumber = r + 1;
    const builder = newDayBuilder(lineNumber, dateText);
    builder.hoursText = hoursText === '' ? null : hoursText;
    for (const line of notes.split(/\r\n|\r|\n/)) {
      const trimmed = line.trimEnd();
      if (trimmed !== '') addNoteLine(builder, trimmed);
    }
    const day = buildDay(builder);
    if (norm(cellOf(row, 'status')) === 'fakturerad') day.parseFlags.push(FLAG.SHEET_SAYS_INVOICED);

    // En sektion per kund och månad (ÅÅÅÅ-MM); ogiltigt datum samlas per kund.
    const key = JSON.stringify([customer, day.date === null ? null : day.date.slice(0, 7)]);
    let section = byKey.get(key);
    if (!section) {
      section = newSection(lineNumber, customer === '' ? null : customer,
        day.date === null ? null : Number(day.date.slice(5, 7)), 'none');
      byKey.set(key, section);
      sections.push(section);
    }
    section.days.push(day);
  }
  return { sections, sheet: true, missingStatus };
}
