// Översikt: rutan Att göra överst. Databasens del ritas direkt. Datumen och uppdragen kommer från samma läsning som
// avsnitten Kommande datum och Uppdrag (setCalendar och setAssignments), så att Drive inte läses en gång till.
import { h } from '../ui.js';
import { formatHours, formatKronor, monthName } from '../core/format.js';
import { daysText } from '../core/companyCalendar.js';
import { databaseTodo, calendarTodo, assignmentTodo } from '../core/todo.js';

const TITLE_ID = 'zb-dash-att-gora';
const NOT_READ = 'Datum och uppdrag från Drive är inte med just nu.';

const monthText = (month) => `${monthName(Number(month.slice(5, 7)))} ${month.slice(0, 4)}`;
const item = (kind, main, detail, { late = false } = {}) => h('li', { class: 'zb-dash__todoitem', 'data-todo': kind },
  h('span', { class: `zb-dash__todomain${late ? ' zb-dash__date--overdue' : ''}` }, main),
  h('span', { class: 'zb-small zb-dash__sub' }, detail));

function overdueItems({ count, ore }) {
  if (count === 0) return [];
  return [item('invoice', h('a', { href: '#/fakturor?status=unpaid' }, `${count} ${count === 1 ? 'förfallen faktura' : 'förfallna fakturor'}`),
    `${formatKronor(ore)} inkl. moms`, { late: true })];
}

const billingItem = (r) => item('billing',
  h('a', { href: `#/fakturor/ny?kund=${r.customerId}&m=${r.month}` }, `Fakturera ${r.customerName} för ${monthText(r.month)}`),
  `${formatHours(r.minutes)}, ${formatKronor(r.amountOre)} exkl. moms`);

const dateItem = (r) => item('date', r.link === null ? r.what : h('a', { href: r.link, target: '_blank', rel: 'noopener' }, r.what),
  `${r.date}, ${daysText(r.daysLeft)}`, { late: r.daysLeft < 0 });

const assignmentItem = (a) => item('assignment',
  `Förläng eller ersätt uppdraget ${a.what === '' ? a.customer : `${a.customer} · ${a.what}`}`, `slutar ${a.end}, ${daysText(a.daysLeft)}`);

/**
 * Rutan och funktionerna som fyller på den. result är läget från loadCalendar och loadAssignments. timeline är
 * uppgifterna från tidslinjen (timelineTodo), som då ersätter datumen från kalendern, eller null.
 */
export function todoSection({ entries, invoices, today, timeline = null }) {
  const fromDatabase = databaseTodo({ entries, invoices, today });
  let calendar = null;
  let assignments = null;
  const card = h('div', { class: 'zb-card zb-dash__moneycard' });
  const el = h('section', { class: 'zb-dash__section zb-dash__todo', 'aria-labelledby': TITLE_ID },
    h('h2', { class: 'zb-h3', id: TITLE_ID }, 'Att göra'), card);

  function draw() {
    const items = [
      ...overdueItems(fromDatabase.overdue),
      ...(timeline ?? []).map(dateItem),
      ...(calendar?.status === 'ok' ? calendarTodo(calendar.rows, today).map(dateItem) : []),
      ...fromDatabase.billing.map(billingItem),
      ...(assignments?.status === 'ok' ? assignmentTodo(assignments.rows, entries, today).map(assignmentItem) : []),
    ];
    // Tomt får inte låta som att allt är klart när en del inte har kunnat läsas.
    const unread = [calendar, assignments].some((r) => r !== null && r.status !== 'ok' && r.status !== 'not_configured');
    card.replaceChildren(...[
      items.length > 0 ? h('ul', { class: 'zb-dash__todorows' }, items) : h('p', { class: 'zb-body' }, 'Inget att göra just nu.'),
      timeline === null ? null : h('p', { class: 'zb-small zb-dash__sub' }, h('a', { href: '#/tidslinje' }, 'Visa tidslinjen')),
      unread ? h('p', { class: 'zb-small zb-dash__sub' }, NOT_READ) : null,
    ].filter(Boolean));
  }
  draw();
  return {
    el,
    setCalendar(result) { calendar = result; draw(); },
    setAssignments(result) { assignments = result; draw(); },
  };
}
