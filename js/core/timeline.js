// Tidslinjen: egna uppgifter (company_tasks), fakturering och räkenskapsårets datum som en lista. Rena funktioner.
import { addDays, addMonths, lastDayOfMonth, monthName, parseIsoDate } from './format.js';
import { toInvoice } from './dashboard.js';
import { displayStatus } from './invoice.js';
import { fiscalYearsUntil, monthsBetween } from './fiscalYear.js';
import { daysBetween } from './companyCalendar.js';
import { SOON_DAYS } from './todo.js';

export const CATEGORIES = [
  { key: 'billing', label: 'Fakturering' },
  { key: 'tax', label: 'Skatteverket' },
  { key: 'company', label: 'Bolag & bokslut' },
];
export const REPEAT_MONTHS = 12;
const AHEAD_MONTHS = 12;

/**
 * @typedef {object} TimelineItem
 * @property {string} key        unik på sidan
 * @property {string|null} date  ÅÅÅÅ-MM-DD, eller null när datumet inte är känt
 * @property {string} title
 * @property {'billing'|'tax'|'company'} category
 * @property {string} note
 * @property {string|null} link  extern adress (https)
 * @property {string|null} href  sida i appen
 * @property {boolean} done
 * @property {boolean} milestone ett datum att känna till, inget att göra
 * @property {number|null} taskId  raden i company_tasks
 * @property {string|null} autoKey framräknad men bockas av för hand
 */
const item = (fields) => ({
  note: '', link: null, href: null, done: false, milestone: false, taskId: null, autoKey: null, ...fields,
});

const endOfMonth = (month) => lastDayOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
const monthText = (month) => `${monthName(Number(month.slice(5, 7)))} ${month.slice(0, 4)}`;

/** Den överblickbara remsan: förra månaden till och med samma månad nästa år. to är sista dagen. */
export function stripRange(today) {
  const first = `${today.slice(0, 7)}-01`;
  return { from: addMonths(first, -1), to: endOfMonth(addMonths(first, AHEAD_MONTHS)) };
}

export const ownTasks = (rows) => rows.filter((r) => r.auto_key === null);

export const taskItems = (rows) => ownTasks(rows).map((r) => item({
  key: `task-${r.id}`, date: r.due_date, title: r.title, category: r.category, note: r.note, link: r.link,
  done: r.done_on !== null, taskId: r.id,
}));

/** Räkenskapsårets slut och de två frister som följer av det. Utan inställt räkenskapsår: inget. */
export function fiscalItems(setting, rows, today) {
  if (setting === null) return [];
  const checked = new Map(rows.filter((r) => r.auto_key !== null).map((r) => [r.auto_key, r]));
  return fiscalYearsUntil(setting, today).flatMap((year) => {
    const within = (months) => addDays(addMonths(addDays(year.to, 1), months), -1);
    const deadline = (kind, months, title, note) => {
      const autoKey = `${kind}:${year.to}`;
      const row = checked.get(autoKey);
      return item({ key: autoKey, autoKey, date: within(months), title, category: 'company', note, done: row !== undefined, taskId: row?.id ?? null });
    };
    return [
      item({ key: `slut:${year.to}`, date: year.to, title: 'Räkenskapsåret slutar', category: 'company', note: year.label,
        done: year.to < today, milestone: true }),
      deadline('stamma', 6, 'Årsstämma, senast', `Inom sex månader efter räkenskapsåret ${year.label}.`),
      deadline('arsredovisning', 7, 'Årsredovisning till Bolagsverket, senast', `Inom sju månader efter räkenskapsåret ${year.label}.`),
    ];
  });
}

/** Faktureringen följer tiden och fakturorna: inget här bockas av för hand. */
export function billingItems(entries, invoices, today) {
  if (entries.length === 0 && invoices.length === 0) return [];
  const billing = (fields) => item({ category: 'billing', ...fields });
  const unbilled = toInvoice(entries).map((r) => billing({
    key: `fakturera-${r.customerId}-${r.month}`, date: endOfMonth(r.month), title: `Fakturera ${r.customerName} för ${monthText(r.month)}`,
    href: `#/fakturor/ny?kund=${r.customerId}&m=${r.month}`, note: 'Bockas av när fakturan är utfärdad.',
  }));
  const thisMonth = today.slice(0, 7);
  const started = entries.some((e) => e.date.startsWith(thisMonth));
  const coming = monthsBetween(started ? addMonths(`${thisMonth}-01`, 1) : today, stripRange(today).to)
    .map((month) => billing({ key: `fakturera-${month}`, date: endOfMonth(month), title: `Fakturera ${monthText(month)}` }));
  const fromInvoices = invoices.filter((inv) => !inv.is_credit_note && !inv.is_credited).flatMap((inv) => {
    const href = `#/fakturor/${inv.id}`;
    const status = displayStatus(inv, today);
    if (status === 'draft') {
      return [billing({ key: `utkast-${inv.id}`, date: inv.period_to, title: `Utfärda utkastet till ${inv.customer_name}`, href })];
    }
    const issued = billing({ key: `faktura-${inv.id}`, date: inv.invoice_date, title: `Faktura ${inv.number} till ${inv.customer_name} utfärdad`, href, done: true });
    if (status === 'paid') return [issued];
    return [issued, billing({ key: `betalning-${inv.id}`, date: inv.due_date, title: `${inv.customer_name} ska betala faktura ${inv.number}`, href,
      note: 'Bockas av när fakturan är markerad som betald.' })];
  });
  return [...unbilled, ...coming, ...fromInvoices];
}

/** I datumordning. Det som saknar datum ligger sist. */
export const sortItems = (items) => [...items].sort((a, b) => {
  if (a.date === b.date) return a.title.localeCompare(b.title, 'sv');
  if (a.date === null) return 1;
  if (b.date === null) return -1;
  return a.date < b.date ? -1 : 1;
});

export const isLate = (it, today) => !it.done && !it.milestone && it.date !== null && it.date < today;

/** Det som Översikts Att göra visar, i fliken Bolagskalenders form. Faktureringen visas redan där från databasen. */
export function timelineTodo(rows, setting, today) {
  return sortItems([...taskItems(rows), ...fiscalItems(setting, rows, today)])
    .filter((it) => !it.done && !it.milestone && it.date !== null)
    .map((it) => ({ date: it.date, what: it.title, link: it.link, daysLeft: daysBetween(today, it.date) }))
    .filter((r) => r.daysLeft <= SOON_DAYS);
}

/** Datumen för en ny uppgift: bara datumet, eller samma dag varje månad (månadens sista dag när den är kortare). */
export const repeatDates = (date, monthly) => (monthly && date !== null
  ? Array.from({ length: REPEAT_MONTHS }, (_, i) => addMonths(date, i)) : [date]);

export const TASK_ERRORS = {
  title: 'Skriv vad som ska göras.',
  date: 'Skriv datumet som ÅÅÅÅ-MM-DD.',
  repeat: 'Ange ett datum för att kunna upprepa uppgiften.',
  link: 'Länken måste börja med https://.',
};

/** Formulärets text till en rad i company_tasks: { task } eller { error }. */
export function readTask({ title, date, category, note, link, monthly = false }) {
  const what = title.trim();
  if (what === '') return { error: TASK_ERRORS.title };
  const due = date.trim() === '' ? null : parseIsoDate(date);
  if (due === null && date.trim() !== '') return { error: TASK_ERRORS.date };
  if (monthly && due === null) return { error: TASK_ERRORS.repeat };
  const url = link.trim();
  if (url !== '' && !/^https:\/\/./.test(url)) return { error: TASK_ERRORS.link };
  return { task: { title: what, due_date: due, category, note: note.trim(), link: url === '' ? null : url } };
}

/** Spåret som en rad ur Bolagskalender hamnar i. Går att ändra efteråt. */
export function guessCategory(what) {
  const text = what.toLowerCase();
  if (/årsredovisning|årsstämma|bokslut|bolagsverket/.test(text)) return 'company';
  if (/skatt|moms|deklar|arbetsgivar|fyllnadsinbetalning/.test(text)) return 'tax';
  if (/faktur/.test(text)) return 'billing';
  return 'company';
}

/** Raderna ur Bolagskalender som inte redan finns (samma datum och text), som rader för company_tasks. */
export function calendarTasks(calendarRows, rows) {
  const known = new Set(rows.map((r) => `${r.due_date}|${r.title}`));
  return calendarRows.filter((r) => !known.has(`${r.date}|${r.what}`)).map((r) => ({
    title: r.what.slice(0, 200), due_date: r.date, category: guessCategory(r.what), note: r.note.slice(0, 2000), link: r.link,
    done_on: r.done ? r.date : null,
  }));
}
