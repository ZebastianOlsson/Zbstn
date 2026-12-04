// Inklistrade rader från kalkylarket (Google Sheets eller Excel, tabbseparerat) till samma form som parseDiary.
import { parseIsoDate } from './format.js';
import { FLAG, newDayBuilder, buildDay, addNoteLine } from './diary.js';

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

const firstFilledRow = (rows) => rows.findIndex((r) => r.some((c) => c.trim() !== ''));

/** Första icke-tomma raden är en rubrikrad (minst två celler) eller en datumrad (minst tre celler). */
export function looksLikeSheetPaste(text) {
  const rows = parseTsv(text);
  const first = firstFilledRow(rows);
  if (first < 0) return false;
  const cells = rows[first];
  if (cells.length >= 2 && headerColumns(cells)) return true;
  return cells.length >= 3 && ISO_LIKE.test(cells[0].trim());
}

/** @returns {{sections: import('./diary.js').Section[]}} */
export function parseSheetPaste(text) {
  const rows = parseTsv(text);
  const first = firstFilledRow(rows);
  const sections = [];
  if (first < 0) return { sections };

  const header = headerColumns(rows[first]);
  const columns = header ?? DEFAULT_COLUMNS;
  const cellOf = (row, name) => (name in columns ? row[columns[name]] ?? '' : '');
  const byKey = new Map();

  for (let r = header ? first + 1 : first; r < rows.length; r++) {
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

    const date = parseIsoDate(dateText);
    const month = date === null ? null : Number(date.slice(5, 7));
    const key = JSON.stringify([customer, month]);
    let section = byKey.get(key);
    if (!section) {
      section = { lineNumber, customerName: customer === '' ? null : customer, month, status: 'none', days: [], lineIssues: [] };
      byKey.set(key, section);
      sections.push(section);
    }
    section.days.push(day);
  }
  return { sections };
}
