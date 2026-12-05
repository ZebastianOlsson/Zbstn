// Fakturorna: lista med status, belopp och förfallodatum, filter på status, kund, betalt år och intäkt i adressen.
import { h } from '../ui.js';
import { formatKronor, monthName } from '../core/format.js';
import { displayStatus, periodText, STATUS_LABEL } from '../core/invoice.js';
import { filterInvoices } from '../invoiceData.js';

const STATUS_CHOICES = [
  ['all', 'Alla'],
  ['draft', 'Utkast'],
  ['unpaid', 'Obetalda'],
  ['paid', 'Betalda'],
  ['credit', 'Kredit'],
];

let nextId = 0;

function field(label, input) {
  const id = `fakturor-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field' }, h('label', { for: id }, label), input);
}

const YEAR = /^[0-9]{4}$/;
const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/**
 * ctx = { api, navigate, params: { status?, kund?, betald?, fakturaar?, fakturamanad? }, today }
 * betald=ÅÅÅÅ visar exakt de rader som kortet Betalt i år på Översikt räknar (countsAsPaidIn), med summan ovanför.
 * fakturaar=ÅÅÅÅ och fakturamanad=ÅÅÅÅ-MM (som vinner) visar exakt de rader som Översikt räknar som intäkt
 * (countsAsRevenue), med summan exkl. moms ovanför. Då gäller varken status eller kund; byter ägaren någon av dem
 * lämnar hon det urvalet.
 */
export async function render(el, { api, navigate, params, today }) {
  const revenuePeriod = MONTH.test(params.fakturamanad ?? '') ? params.fakturamanad
    : YEAR.test(params.fakturaar ?? '') ? params.fakturaar : '';
  const paidYear = !revenuePeriod && YEAR.test(params.betald ?? '') ? params.betald : '';
  const special = Boolean(revenuePeriod || paidYear); // status och kund gäller inte
  const status = !special && STATUS_CHOICES.some(([value]) => value === params.status) ? params.status : 'all';
  const box = h('section', { class: 'zb-invoices', 'aria-label': 'Fakturor', 'data-state': 'loading' });
  el.replaceChildren(h('div', { class: 'zb-invoices__page' },
    h('div', { class: 'zb-invoices__top' },
      h('h1', { class: 'zb-h2' }, 'Fakturor'),
      h('a', { href: '#/fakturor/ny', class: 'zb-btn zb-btn--primary' }, 'Ny faktura')),
    box));

  const rows = await api.selectAll('invoice_list', 'select=*&order=number.desc.nullsfirst,id.desc');
  const customers = [...new Map(rows.map((r) => [String(r.customer_id), r.customer_name])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'sv'));
  const kund = !special && customers.some(([id]) => id === params.kund) ? params.kund : '';

  /** Filtren står i adressen, så att listan går att ladda om och gå tillbaka till. */
  function go(nextStatus, nextKund) {
    const query = new URLSearchParams();
    if (nextStatus !== 'all') query.set('status', nextStatus);
    if (nextKund) query.set('kund', nextKund);
    const search = query.toString();
    navigate(search ? `#/fakturor?${search}` : '#/fakturor');
  }

  const statusSelect = h('select', { name: 'status', onchange: () => go(statusSelect.value, kund) },
    STATUS_CHOICES.map(([value, label]) => h('option', { value }, label)));
  statusSelect.value = status;
  const customerSelect = h('select', { name: 'kund', onchange: () => go(status, customerSelect.value) },
    h('option', { value: '' }, 'Alla'),
    customers.map(([id, name]) => h('option', { value: id }, name)));
  customerSelect.value = kund;

  const shown = filterInvoices(rows, { status, customerId: kund, paidYear, revenuePeriod }, today);
  const sumOf = (key) => formatKronor(shown.reduce((sum, r) => sum + r[key], 0));
  const summary = (className, text) => h('div', { class: 'zb-invoices__paid' },
    h('p', { class: `zb-body ${className}` }, text),
    h('a', { href: '#/fakturor' }, 'Visa alla fakturor'));
  box.replaceChildren(
    h('div', { class: 'zb-invoices__filters' }, field('Status', statusSelect), field('Kund', customerSelect)),
    paidYear ? summary('zb-invoices__paidline', `Betalt och återbetalt ${paidYear}: ${sumOf('total_ore')}`) : null,
    revenuePeriod ? summary('zb-invoices__revenueline', `Intäkt exkl. moms ${periodName(revenuePeriod)}: ${sumOf('amount_ex_vat_ore')}`) : null,
    shown.length > 0 ? table(shown, today, { exVat: Boolean(revenuePeriod) })
      : h('p', { class: 'zb-body zb-invoices__empty' }, rows.length === 0 ? 'Inga fakturor ännu.' : 'Inga fakturor med det urvalet.'));
  box.dataset.filter = `${status}|${kund}`;
  if (paidYear) box.dataset.paid = paidYear;
  if (revenuePeriod) box.dataset.revenue = revenuePeriod;
  box.dataset.state = 'ready';
}

/** '2026' eller 'december 2026'. */
const periodName = (period) => (period.length === 4 ? period : `${monthName(Number(period.slice(5, 7)))} ${period.slice(0, 4)}`);

/** exVat: en kolumn med beloppet exkl. moms, som intäktens summa bygger på. */
function table(rows, today, { exVat = false } = {}) {
  const head = ['Nummer', 'Kund', 'Period', 'Fakturadatum', 'Förfallodatum', ...(exVat ? ['Belopp exkl. moms'] : []), 'Belopp inkl. moms', 'Status'];
  const numeric = new Set(['Belopp exkl. moms', 'Belopp inkl. moms']);
  return h('div', { class: 'zb-invoices__tablewrap' },
    h('table', { class: 'zb-invoices__table' },
      h('thead', {}, h('tr', {}, head.map((text) => h('th', { scope: 'col', class: numeric.has(text) ? 'zb-num' : null }, text)))),
      h('tbody', {}, rows.map((r) => {
        const shown = displayStatus(r, today);
        return h('tr', {},
          h('td', {}, h('a', { href: `#/fakturor/${r.id}`, class: 'zb-invoices__link' }, r.number == null ? 'Utkast' : String(r.number))),
          h('td', { class: 'zb-invoices__customer' }, r.customer_name),
          h('td', { class: 'zb-invoices__period' }, periodText(r.period_from, r.period_to)),
          h('td', {}, r.invoice_date ?? ''),
          h('td', {}, r.due_date ?? ''),
          exVat ? h('td', { class: 'zb-num' }, formatKronor(r.amount_ex_vat_ore)) : null,
          h('td', { class: 'zb-num' }, formatKronor(r.total_ore)),
          h('td', {}, h('span', { class: `zb-invoices__status zb-invoices__status--${shown}` }, STATUS_LABEL[shown])));
      }))));
}
