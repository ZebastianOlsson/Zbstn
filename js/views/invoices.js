// Fakturorna: lista med status, belopp och förfallodatum, filter på status, kund och betalt år i adressen.
import { h } from '../ui.js';
import { formatKronor } from '../core/format.js';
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

/**
 * ctx = { api, navigate, params: { status?, kund?, betald? }, today }
 * betald=ÅÅÅÅ visar exakt de rader som kortet Betalt i år på Översikt räknar (countsAsPaidIn), med summan ovanför.
 * Då gäller varken status eller kund; byter ägaren någon av dem lämnar hon det urvalet.
 */
export async function render(el, { api, navigate, params, today }) {
  const paidYear = /^[0-9]{4}$/.test(params.betald ?? '') ? params.betald : '';
  const status = !paidYear && STATUS_CHOICES.some(([value]) => value === params.status) ? params.status : 'all';
  const box = h('section', { class: 'zb-invoices', 'aria-label': 'Fakturor', 'data-state': 'loading' });
  el.replaceChildren(h('div', { class: 'zb-invoices__page' },
    h('div', { class: 'zb-invoices__top' },
      h('h1', { class: 'zb-h2' }, 'Fakturor'),
      h('a', { href: '#/fakturor/ny', class: 'zb-btn zb-btn--primary' }, 'Ny faktura')),
    box));

  const rows = await api.selectAll('invoice_list', 'select=*&order=number.desc.nullsfirst,id.desc');
  const customers = [...new Map(rows.map((r) => [String(r.customer_id), r.customer_name])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'sv'));
  const kund = !paidYear && customers.some(([id]) => id === params.kund) ? params.kund : '';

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

  const shown = filterInvoices(rows, { status, customerId: kund, paidYear }, today);
  box.replaceChildren(
    h('div', { class: 'zb-invoices__filters' }, field('Status', statusSelect), field('Kund', customerSelect)),
    paidYear ? h('div', { class: 'zb-invoices__paid' },
      h('p', { class: 'zb-body zb-invoices__paidline' },
        `Betalt och återbetalt ${paidYear}: ${formatKronor(shown.reduce((sum, r) => sum + r.total_ore, 0))}`),
      h('a', { href: '#/fakturor' }, 'Visa alla fakturor')) : null,
    shown.length > 0 ? table(shown, today)
      : h('p', { class: 'zb-body zb-invoices__empty' }, rows.length === 0 ? 'Inga fakturor ännu.' : 'Inga fakturor med det urvalet.'));
  box.dataset.filter = `${status}|${kund}`;
  if (paidYear) box.dataset.paid = paidYear;
  box.dataset.state = 'ready';
}

function table(rows, today) {
  const head = ['Nummer', 'Kund', 'Period', 'Fakturadatum', 'Förfallodatum', 'Belopp inkl. moms', 'Status'];
  return h('div', { class: 'zb-invoices__tablewrap' },
    h('table', { class: 'zb-invoices__table' },
      h('thead', {}, h('tr', {}, head.map((text, i) => h('th', { scope: 'col', class: i === 5 ? 'zb-num' : null }, text)))),
      h('tbody', {}, rows.map((r) => {
        const shown = displayStatus(r, today);
        return h('tr', {},
          h('td', {}, h('a', { href: `#/fakturor/${r.id}`, class: 'zb-invoices__link' }, r.number == null ? 'Utkast' : String(r.number))),
          h('td', { class: 'zb-invoices__customer' }, r.customer_name),
          h('td', { class: 'zb-invoices__period' }, periodText(r.period_from, r.period_to)),
          h('td', {}, r.invoice_date ?? ''),
          h('td', {}, r.due_date ?? ''),
          h('td', { class: 'zb-num' }, formatKronor(r.total_ore)),
          h('td', {}, h('span', { class: `zb-invoices__status zb-invoices__status--${shown}` }, STATUS_LABEL[shown])));
      }))));
}
