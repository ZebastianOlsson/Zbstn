// Översikt: avsnittet Uppdrag. Läser fliken Uppdrag från Drive (companyData.js) och räknar status, dagar kvar och
// timmar i core/assignments.js. Text från arket ritas bara som textnoder. Avtal blir länk bara för https (parseLink).
import { h } from '../ui.js';
import { formatHours } from '../core/format.js';
import { daysText } from '../core/companyCalendar.js';
import { assignmentOverview } from '../core/assignments.js';
import { loadAssignments, ASSIGNMENTS_TAB } from '../companyData.js';
import { driveState } from './driveState.js';
import { problemList } from './problemList.js';

const TITLE_ID = 'zb-dash-uppdrag';
const MISSING_TAB = 'Skapa fliken Uppdrag i kalkylarket med rubrikerna Kund och Slut.';
const EMPTY = 'Inga pågående uppdrag. Skriv in dina uppdrag i fliken Uppdrag.';
const EXTEND = 'Dags att förlänga eller hitta nästa uppdrag.';
const generation = new WeakMap(); // en äldre läsning får inte skriva över en nyare i samma hållare

function dateText(item) {
  if (item.status === 'upcoming') return `börjar ${item.start}`;
  return item.end === null ? 'tills vidare' : `slutar ${item.end}, ${daysText(item.daysLeft)}`;
}

function hoursText(item) {
  if (item.status === 'upcoming') return null;
  if (!item.hasCustomer) return `Ingen tid i appen på ${item.customer}.`;
  return item.start === null ? formatHours(item.minutes) : `${formatHours(item.minutes)} sedan ${item.start}`;
}

function assignmentRow(item) {
  const hours = hoursText(item);
  return h('li', { class: 'zb-dash__assignment' },
    h('span', { class: 'zb-dash__assignmenttitle' }, item.what === '' ? item.customer : `${item.customer} · ${item.what}`),
    h('span', { class: `zb-dash__date${item.status === 'ending' ? ' zb-dash__date--soon' : ''}` }, dateText(item)),
    item.link === null ? null : h('a', { class: 'zb-dash__callink', href: item.link, target: '_blank', rel: 'noopener' }, 'Avtal'),
    item.status === 'ending' ? h('span', { class: 'zb-body zb-dash__assignmentline' }, EXTEND) : null,
    hours === null ? null : h('span', { class: 'zb-body zb-dash__assignmentline' }, hours),
    item.note === '' ? null : h('span', { class: 'zb-small zb-dash__sub zb-dash__assignmentline' }, item.note));
}

function drawAssignments(result, { entries, today }) {
  const { items, endedCount } = assignmentOverview(result.rows, entries, today);
  return [
    items.length === 0 ? h('p', { class: 'zb-body' }, EMPTY) : h('ul', { class: 'zb-dash__assignmentrows' }, items.map(assignmentRow)),
    endedCount > 0 ? h('p', { class: 'zb-small zb-dash__sub' },
      endedCount === 1 ? '1 avslutat uppdrag visas inte.' : `${endedCount} avslutade uppdrag visas inte.`) : null,
    problemList(result.problems.map((p) => ({ tab: ASSIGNMENTS_TAB, ...p }))),
  ];
}

/**
 * Läser fliken Uppdrag och ritar avsnittet i holder. Sätter holder.dataset.assignments till 'loading', 'ok' eller
 * lägets status. Hållaren är dold när Drive inte är inställt eller anslutet. ctx = { entries, today, api, google, onResult? },
 * där onResult får läget (till Att göra).
 */
export async function assignmentsSection(holder, ctx) {
  const { api, google } = ctx;
  const mine = (generation.get(holder) ?? 0) + 1;
  generation.set(holder, mine);
  holder.dataset.assignments = 'loading';
  // Läsmeddelandet visas bara när Drive går att läsa, så att den som inte använder Drive inte ser en ruta blinka till.
  holder.hidden = !(google.isConfigured() && google.isConnected());
  holder.replaceChildren(h('h2', { class: 'zb-h3', id: TITLE_ID }, 'Uppdrag'),
    h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, 'Läser uppdrag från Drive…'));
  let result;
  try {
    result = await loadAssignments(api, google);
  } catch (err) {
    console.error('Uppdragen gick inte att läsa', err);
    result = { status: 'failed' };
  }
  if (mine !== generation.get(holder) || !holder.isConnected) return;
  ctx.onResult?.(result);
  if (result.status === 'not_configured' || result.status === 'not_connected') {
    holder.hidden = true;
    holder.replaceChildren();
    holder.dataset.assignments = result.status;
    return;
  }
  let body;
  if (result.status === 'ok') {
    try {
      body = drawAssignments(result, ctx);
    } catch (err) {
      console.error('Uppdragen gick inte att visa', err);
      result = { status: 'failed' };
    }
  }
  if (result.status === 'missing_tab') {
    body = [h('p', { class: 'zb-body' }, MISSING_TAB)];
  } else if (result.status !== 'ok') {
    body = [driveState(result, {
      google, reload: () => assignmentsSection(holder, ctx), connectText: 'Anslut Drive för att se dina uppdrag.', tab: result.tab ?? ASSIGNMENTS_TAB,
    })];
  }
  holder.hidden = false;
  holder.replaceChildren(h('h2', { class: 'zb-h3', id: TITLE_ID }, 'Uppdrag'),
    h('div', { class: 'zb-card zb-dash__moneycard' }, body));
  holder.dataset.assignments = result.status;
}
