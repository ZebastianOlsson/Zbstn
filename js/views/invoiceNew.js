// Ny faktura: välj kund och period, se den ofakturerade tiden (förkryssad) med förhandssumma och skapa utkastet.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { formatHours, formatKronor, parseIsoDate, lastDayOfMonth } from '../core/format.js';
import { lineAmount, previousMonth, VAT_RATE_PERCENT } from '../core/invoice.js';
import { notesSummary } from '../core/notes.js';
import { previewTotals, unbilledEntries } from '../invoiceData.js';
import { parseMonth } from '../timeData.js';

const CUSTOMER_ERROR = 'Välj en kund.';
const DATE_ERROR = 'Skriv datumen som ÅÅÅÅ-MM-DD.';
const PERIOD_ERROR = 'Perioden måste börja före den slutar.';
const NOTHING_CHOSEN = 'Välj minst en tidpost.';

let nextId = 0;

function field(label, input) {
  const id = `ny-faktura-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field' }, h('label', { for: id }, label), input);
}

const dateInput = (name, value) => h('input', { type: 'text', name, value, inputmode: 'numeric', placeholder: 'ÅÅÅÅ-MM-DD', autocomplete: 'off' });

/** Summorna som tabellrader: exkl. moms, moms, öresutjämning (bara när den inte är noll) och att betala. */
function totalsRows(t) {
  return [
    ['Summa exkl. moms', t.exVat],
    [`Moms ${VAT_RATE_PERCENT} %`, t.vat],
    ...(t.rounding !== 0 ? [['Öresutjämning', t.rounding]] : []),
    ['Att betala', t.total],
  ].map(([label, ore]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'zb-num' }, formatKronor(ore))));
}

/** ctx = { api, navigate, setLeaveGuard, params: { kund?, m? }, today } */
export async function render(el, { api, navigate, setLeaveGuard, params, today }) {
  const customers = await api.select('customers', 'select=*&order=name,id');
  // m=ÅÅÅÅ-MM förväljer hela månaden; utan m, eller med ett trasigt värde, gäller förra månaden.
  const asked = parseMonth(params.m);
  const period = asked
    ? { from: `${lastDayOfMonth(asked.year, asked.month).slice(0, 8)}01`, to: lastDayOfMonth(asked.year, asked.month) }
    : previousMonth(today);
  const active = customers.filter((c) => c.is_active);
  const preselected = customers.find((c) => String(c.id) === params.kund) ?? (active.length === 1 ? active[0] : null);

  const fields = {
    customer: h('select', { name: 'customer' },
      h('option', { value: '' }, 'Välj kund'),
      customers.map((c) => h('option', { value: c.id }, c.is_active ? c.name : `${c.name} (inaktiv)`))),
    from: dateInput('from', period.from),
    to: dateInput('to', period.to),
  };
  fields.customer.value = preselected ? String(preselected.id) : '';
  const initial = { customer: fields.customer.value, from: period.from, to: period.to };

  /**
   * entries: tiden som visas, för kunden och perioden i key. unticked: id:n som ägaren kryssat ur; de behålls när
   * tiden hämtas på nytt, så att ett ändrat datum inte kryssar i dem igen. loading: pågående hämtning.
   */
  const state = { key: null, entries: [], unticked: new Set(), loading: null, loadCount: 0 };

  const message = h('p', { class: 'zb-body zb-invoice-new__message' });
  const tableBody = h('tbody');
  const totals = h('table', { class: 'zb-invoice__totals' });
  // Radernas belopp avrundas var för sig, men summan räknas per projekt (som på fakturan).
  const approxNote = h('p', { class: 'zb-small zb-invoice-new__note' }, 'Summan räknas per projekt och kan skilja några öre från raderna.');
  const list = h('section', { class: 'zb-invoice-new__entries', 'aria-label': 'Ofakturerad tid', 'data-state': 'idle' },
    message,
    h('div', { class: 'zb-invoice__tablewrap' },
      h('table', { class: 'zb-invoice__table zb-invoice-new__table' },
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col', class: 'zb-invoice__tickcol' }, 'Med'),
          h('th', { scope: 'col', class: 'zb-invoice__datecol' }, 'Datum'),
          h('th', { scope: 'col' }, 'Projekt'),
          h('th', { scope: 'col', class: 'zb-num' }, 'Timmar'),
          h('th', { scope: 'col' }, 'Anteckningar'),
          h('th', { scope: 'col', class: 'zb-num' }, 'Belopp (ca)'))),
        tableBody)),
    approxNote,
    totals);

  const create = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Skapa utkast');
  const form = h('form', { class: 'zb-form zb-card zb-invoice-new__form', 'aria-label': 'Ny faktura', onsubmit: onCreate },
    h('div', { class: 'zb-invoice-new__fields' },
      field('Kund', fields.customer), field('Från', fields.from), field('Till', fields.to)),
    list,
    h('div', { class: 'zb-form__actions' }, create));

  /** Kund och period ur fälten, eller { error }. */
  function readChoice() {
    const customer = customers.find((c) => String(c.id) === fields.customer.value);
    if (!customer) return { error: CUSTOMER_ERROR };
    const from = parseIsoDate(fields.from.value);
    const to = parseIsoDate(fields.to.value);
    if (!from || !to) return { error: DATE_ERROR };
    if (from > to) return { error: PERIOD_ERROR };
    return { customer, from, to, key: `${customer.id}|${from}|${to}` };
  }

  const ticked = () => state.entries.filter((e) => !state.unticked.has(e.id));

  function showList(text, entries) {
    message.textContent = text;
    message.hidden = text === '';
    tableBody.replaceChildren(...entries.map((e) => {
      const box = h('input', {
        type: 'checkbox', checked: !state.unticked.has(e.id),
        'aria-label': `Ta med ${e.date}, ${e.projectName}, ${formatHours(e.minutes)}`,
        onchange: () => {
          if (box.checked) state.unticked.delete(e.id);
          else state.unticked.add(e.id);
          drawTotals();
        },
      });
      return h('tr', {},
        h('td', { class: 'zb-invoice__tickcol' }, box),
        h('td', { class: 'zb-invoice__datecol' }, e.date),
        h('td', {}, e.projectName),
        h('td', { class: 'zb-num' }, formatHours(e.minutes)),
        h('td', { class: 'zb-invoice__notes' }, notesSummary(e.notes, 80)),
        h('td', { class: 'zb-num' }, formatKronor(lineAmount(e.minutes, e.rateOre))));
    }));
    tableBody.closest('table').hidden = entries.length === 0;
    approxNote.hidden = entries.length === 0;
    drawTotals();
  }

  function drawTotals() {
    const chosen = ticked();
    totals.hidden = chosen.length === 0;
    totals.replaceChildren(h('tbody', {}, totalsRows(previewTotals(chosen))));
  }

  /** Hämtar tiden för kunden och perioden i fälten. Svarar med vald kund och period, eller { error }. */
  function load() {
    const choice = readChoice();
    if (choice.error) {
      ++state.loadCount;
      Object.assign(state, { key: null, entries: [], loading: null });
      clearError(list);
      showList(choice.error === CUSTOMER_ERROR ? 'Välj en kund för att se den ofakturerade tiden.' : choice.error, []);
      list.dataset.state = 'idle';
      return Promise.resolve(choice);
    }
    // Samma kund och period som redan hämtats (eller hämtas): ingen ny hämtning.
    if (choice.key === state.key && state.loading) return state.loading;
    const current = ++state.loadCount;
    state.key = choice.key;
    list.dataset.state = 'loading';
    state.loading = unbilledEntries(api, choice.customer, choice.from, choice.to).then((entries) => {
      if (current !== state.loadCount) return state.loading;
      state.entries = entries;
      clearError(list);
      showList(entries.length === 0 ? 'Det finns ingen ofakturerad tid för kunden i perioden.' : '', entries);
      list.dataset.state = 'ready';
      return choice;
    }, (err) => {
      if (current !== state.loadCount) return state.loading;
      state.key = null;
      state.entries = [];
      showList('', []);
      showError(list, errorText(err));
      list.dataset.state = 'error';
      return { error: errorText(err) };
    });
    return state.loading;
  }

  async function onCreate(event) {
    event.preventDefault();
    if (create.disabled) return;
    clearError(form);
    let id;
    try {
      id = await busy(create, async () => {
        const choice = readChoice();
        if (choice.error) return { error: choice.error };
        // Tiden som visas ska höra till kunden och perioden i fälten.
        const loaded = await load();
        if (loaded.error) return loaded;
        const ids = ticked().map((e) => e.id);
        if (ids.length === 0) return { error: NOTHING_CHOSEN };
        return { id: await api.rpc('create_draft', { p_customer_id: choice.customer.id, p_from: choice.from, p_to: choice.to, p_entry_ids: ids }) };
      }, 'Skapar…');
    } catch (err) {
      return void showError(form, errorText(err)); // valen ligger kvar
    }
    if (id.error) return void showError(form, id.error);
    navigate(`#/fakturor/${id.id}`);
  }

  fields.customer.addEventListener('change', () => { clearError(form); load(); });
  fields.from.addEventListener('change', () => { clearError(form); load(); });
  fields.to.addEventListener('change', () => { clearError(form); load(); });

  setLeaveGuard(() => fields.customer.value !== initial.customer || fields.from.value !== initial.from
    || fields.to.value !== initial.to || state.unticked.size > 0);
  el.replaceChildren(h('div', { class: 'zb-invoice-new' },
    h('p', { class: 'zb-invoice__back' }, h('a', { href: '#/fakturor' }, '← Fakturor')),
    h('h1', { class: 'zb-h2' }, 'Ny faktura'),
    form));
  await load();
}
