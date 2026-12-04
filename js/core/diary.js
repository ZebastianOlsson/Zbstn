import { checkHours, parseIsoDate, parseMonthName } from './format.js';
import { createIndentTracker, measureIndent } from './notes.js';

/**
 * @typedef {{level: number, text: string}} NoteItem
 * @typedef {{lineNumber: number, dateText: string, date: string|null, hoursText: string|null,
 *   minutes: number|null, notes: NoteItem[], parseFlags: string[]}} Day
 * @typedef {{lineNumber: number, customerName: string|null, month: number|null,
 *   status: 'none'|'invoiced'|'not_invoiced'|'other', days: Day[],
 *   lineIssues: {lineNumber: number, flag: string, text: string}[]}} Section
 */

export const FLAG = Object.freeze({
  // Fel
  INVALID_DATE: 'invalid_date',
  MISSING_HOURS: 'missing_hours',
  INVALID_HOURS: 'invalid_hours',
  // Varningar
  DUPLICATE_IN_PASTE: 'duplicate_in_paste',
  ALREADY_IN_DATABASE: 'already_in_database',
  YEAR_DEVIATES: 'year_deviates',
  MONTH_DEVIATES: 'month_deviates',
  FUTURE_DATE: 'future_date',
  OUT_OF_ORDER: 'out_of_order',
  TOO_MANY_HOURS: 'too_many_hours',
  UNRECOGNIZED_LINE: 'unrecognized_line',
  UNKNOWN_MONTH: 'unknown_month',
  HEADER_SAYS_INVOICED: 'header_says_invoiced',
  DATE_LINE_HAS_TEXT: 'date_line_has_text',
  LOOKS_LIKE_DATE_OR_HOURS: 'looks_like_date_or_hours',
  SHEET_SAYS_INVOICED: 'sheet_says_invoiced',
  // Info
  WEEKEND: 'weekend',
  CONTINUATION_LINE: 'continuation_line',
  NO_BULLET_MARKER: 'no_bullet_marker',
  HOURS_ON_DATE_LINE: 'hours_on_date_line',
});

// \b är ASCII-bara i JS; lookbehind ger samma ordgräns som i .NET.
const HEADER = /^\s*(?<cust>.*?)\s*(?<![\p{L}\p{N}_])Dagbok\s+(?<mon>\p{L}+)\s*(?:\((?<st>[^)]*)\))?\s*$/iu;
const DATE_LINE = /^\s*(?<date>\d{4}-\d{1,2}-\d{1,2})(?!\d)(?<rest>.*)$/u;
const DATE_ANYWHERE = /(?<!\d)\d{4}-\d{1,2}-\d{1,2}(?!\d)/u;
const BULLET = /^(?<ind>[ \t]*)[-•*]\s+(?<text>.+)$/u;

// Text som har formen av timmar, även om värdet är utanför 0–24.
const isHoursToken = (text) => checkHours(text).status !== 'nan';

function statusOf(raw) {
  if (raw === undefined) return 'none';
  switch (raw.trim().toLowerCase()) {
    case 'fakturerad': return 'invoiced';
    case 'ej fakturerad': return 'not_invoiced';
    default: return 'other';
  }
}

function replaceFlags(flags, remove, add) {
  const result = flags.filter((f) => !remove.includes(f));
  if (add) result.push(add);
  return result;
}

export function withDateText(day, text) {
  const date = parseIsoDate(text);
  return {
    ...day,
    dateText: text,
    date,
    parseFlags: replaceFlags(day.parseFlags, [FLAG.INVALID_DATE], date === null ? FLAG.INVALID_DATE : null),
  };
}

export function withHoursText(day, text) {
  const { status, minutes } = checkHours(text);
  const ok = status === 'ok';
  return {
    ...day,
    hoursText: text,
    minutes: ok ? minutes : null,
    parseFlags: replaceFlags(day.parseFlags, [FLAG.MISSING_HOURS, FLAG.INVALID_HOURS], ok ? null : FLAG.INVALID_HOURS),
  };
}

export function newDayBuilder(lineNumber, dateText) {
  return { lineNumber, dateText, hoursText: null, awaitingHours: true, notes: [], flags: [], indent: createIndentTracker() };
}

function flag(builder, f) {
  if (!builder.flags.includes(f)) builder.flags.push(f);
}

export function buildDay(b) {
  const date = parseIsoDate(b.dateText);
  if (date === null) flag(b, FLAG.INVALID_DATE);
  let minutes = null;
  if (b.hoursText === null) flag(b, FLAG.MISSING_HOURS);
  else {
    const h = checkHours(b.hoursText);
    if (h.status === 'ok') minutes = h.minutes;
    else flag(b, FLAG.INVALID_HOURS);
  }
  return {
    lineNumber: b.lineNumber,
    dateText: b.dateText,
    date,
    hoursText: b.hoursText,
    minutes,
    notes: b.notes,
    parseFlags: b.flags,
  };
}

/**
 * Lägger en rad (utan avslutande blanksteg, inte tom) till dagens anteckningar. Gemensam för dagboken och
 * kalkylarksinklistringen: punkttecken, indrag, fortsättningsrad och rad utan punkttecken.
 */
export function addNoteLine(day, line) {
  const bullet = BULLET.exec(line);
  if (bullet) {
    const level = day.indent.next(measureIndent(line));
    day.notes.push({ level, text: bullet.groups.text.trim() });
    return;
  }
  const plain = line.trim();
  if (day.notes.length > 0) {
    const last = day.notes[day.notes.length - 1];
    day.notes[day.notes.length - 1] = { ...last, text: `${last.text} ${plain}` };
    flag(day, FLAG.CONTINUATION_LINE);
  } else {
    day.notes.push({ level: 0, text: plain });
    flag(day, FLAG.NO_BULLET_MARKER);
  }
  // En dag eller timmar som hamnat i anteckningarna ska inte försvinna obemärkt.
  if (DATE_ANYWHERE.test(plain) || isHoursToken(plain)) flag(day, FLAG.LOOKS_LIKE_DATE_OR_HOURS);
}

export function newSection(lineNumber, customerName, month, status) {
  return { lineNumber, customerName, month, status, days: [], lineIssues: [] };
}

/** @returns {{sections: Section[]}} */
export function parseDiary(text) {
  const lines = text.replace(/^﻿+/, '').split(/\r\n|\r|\n/);
  const sections = [];
  let section = null;
  let day = null;

  const closeDay = () => {
    if (day) section.days.push(buildDay(day));
    day = null;
  };
  const ensureSection = (lineNumber) => {
    if (!section) {
      section = newSection(lineNumber, null, null, 'none');
      sections.push(section);
    }
    return section;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const line = lines[i].trimEnd();
    if (line.length === 0) continue;

    const dateLine = DATE_LINE.exec(line);
    if (dateLine) {
      closeDay();
      ensureSection(lineNumber);
      day = newDayBuilder(lineNumber, dateLine.groups.date);
      const rest = dateLine.groups.rest.trim();
      if (isHoursToken(rest)) {
        day.hoursText = rest;
        day.awaitingHours = false;
        flag(day, FLAG.HOURS_ON_DATE_LINE);
      } else if (rest.length > 0) {
        flag(day, FLAG.DATE_LINE_HAS_TEXT);
      }
      continue;
    }

    const bullet = BULLET.exec(line);
    if (!bullet) {
      const header = HEADER.exec(line);
      if (header) {
        const month = parseMonthName(header.groups.mon);
        if (month !== null || day === null) {
          closeDay();
          const cust = header.groups.cust;
          section = newSection(lineNumber, cust.length === 0 ? null : cust, month, statusOf(header.groups.st));
          sections.push(section);
          if (month === null) {
            section.lineIssues.push({ lineNumber, flag: FLAG.UNKNOWN_MONTH, text: line.trim() });
          }
          continue;
        }
      }
    }

    if (day === null) {
      ensureSection(lineNumber).lineIssues.push({ lineNumber, flag: FLAG.UNRECOGNIZED_LINE, text: line.trim() });
      continue;
    }

    if (day.awaitingHours) {
      day.awaitingHours = false;
      if (bullet) flag(day, FLAG.MISSING_HOURS);
      else {
        day.hoursText = line.trim();
        continue;
      }
    }

    addNoteLine(day, line);
  }

  closeDay();
  return { sections };
}
