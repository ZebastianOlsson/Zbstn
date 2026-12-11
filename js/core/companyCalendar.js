// Bolagskalendern: datum som ägaren och redovisningskonsulten skriver in i fliken Bolagskalender.
import { readTable, parseSheetDate } from './sheetTable.js';

export const CALENDAR_HEADERS = ['Datum', 'Vad'];

const MSG = {
  date: 'Datum saknas eller är ogiltigt.',
  what: 'Vad saknas.',
};

const text = (cell) => (typeof cell === 'string' ? cell.trim() : '');

// Ifyllt betyder klar, utom tomt, FALSE, nej och 0.
function isDone(cell) {
  if (typeof cell === 'boolean') return cell;
  if (typeof cell === 'number') return cell !== 0; // arket läses oformaterat, så ett skrivet datum kommer som serienummer
  const value = text(cell).normalize('NFC').toLowerCase();
  return value !== '' && value !== 'false' && value !== 'nej';
}

// Bara adresser som börjar med https:// används.
export function parseLink(cell) {
  const value = text(cell);
  return value.startsWith('https://') && value.length > 'https://'.length ? value : null;
}

export function parseCalendarSheet(values) {
  const { missingHeaders, lines } = readTable(values, CALENDAR_HEADERS);
  const rows = [];
  const problems = [];
  for (const line of lines) {
    // En rad med bara Klar ifyllt (t.ex. kryssrutor ända ner i arket) är ingen post.
    if (['Datum', 'Vad', 'Länk', 'Anteckning'].every((name) => line.isEmpty(name))) continue;
    const date = parseSheetDate(line.cell('Datum'));
    if (date === null) { problems.push({ row: line.row, message: MSG.date }); continue; }
    const what = text(line.cell('Vad'));
    if (what === '') { problems.push({ row: line.row, message: MSG.what }); continue; }
    // Valfria kolumner kan saknas helt: cell() ger då undefined.
    rows.push({
      row: line.row,
      date,
      what,
      done: isDone(line.cell('Klar')),
      link: parseLink(line.cell('Länk')),
      note: text(line.cell('Anteckning')),
    });
  }
  return { missingHeaders, rows, problems };
}

// Hela dagar från a till b (båda ÅÅÅÅ-MM-DD), räknat i UTC så att sommartid inte spelar roll.
export function daysBetween(a, b) {
  const ms = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((ms(b) - ms(a)) / 86400000);
}

export function upcoming(rows, today, days = 60) {
  const open = rows
    .filter((r) => !r.done)
    .map((r) => ({ ...r, daysLeft: daysBetween(today, r.date) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.row - b.row));
  return {
    overdue: open.filter((r) => r.daysLeft < 0),
    soon: open.filter((r) => r.daysLeft >= 0 && r.daysLeft <= days),
    laterCount: open.filter((r) => r.daysLeft > days).length,
  };
}

export function daysText(daysLeft) {
  if (daysLeft === 0) return 'idag';
  if (daysLeft === 1) return 'imorgon';
  if (daysLeft > 1) return `om ${daysLeft} dagar`;
  if (daysLeft === -1) return 'igår';
  return `${-daysLeft} dagar sedan`;
}
