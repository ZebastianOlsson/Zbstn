// Kostnader: månadens eller årets kostnader från arket i Drive, med summering, kategorier, kvitton och en lista över
// det som behöver rättas. Allt läses från Drive varje gång sidan ritas (expenseData.js); ingenting sparas här.
import { h, busy, showError, clearError } from '../ui.js';
import { formatKronor, monthName } from '../core/format.js';
import { GoogleError } from '../google.js';
import { loadExpenses } from '../expenseData.js';
import { FLAG_TEXT, inPeriod, expenseTotals, byCategory } from '../core/expenses.js';

const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const YEAR = /^[0-9]{4}$/;
const CONNECT_CODES = new Set(['not_connected', 'expired', 'denied', 'popup']); // felen där Anslut Drive är rätt knapp

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const money = (ore) => (ore === null || ore === undefined ? '' : formatKronor(ore));
const count = (n) => `${n} ${n === 1 ? 'kostnad' : 'kostnader'}`;
let nextId = 0;

/** m=ÅÅÅÅ-MM (förval innevarande månad) eller ar=ÅÅÅÅ, som tar över. */
function periodOf(params, today) {
  if (YEAR.test(params.ar ?? '')) return { year: params.ar, month: null };
  const month = MONTH.test(params.m ?? '') ? params.m : today.slice(0, 7);
  return { year: month.slice(0, 4), month };
}

const periodText = (p) => (p.month ? `${monthName(Number(p.month.slice(5, 7)))} ${p.year}` : p.year);

/** Adressen till en period och ett kategorifilter. */
function hrefFor(period, category = '') {
  const query = new URLSearchParams(period.month ? { m: period.month } : { ar: period.year });
  if (category) query.set('kategori', category);
  return `#/kostnader?${query}`;
}

function field(label, input) {
  const id = `kostnader-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field' }, h('label', { for: id }, label), input);
}

const flagChip = (code) => {
  const flag = FLAG_TEXT[code];
  return h('span', { class: `zb-chip zb-flag zb-flag--${flag.severity}`, title: flag.message }, flag.label);
};

const receiptHref = (file) => file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`;
const receiptLink = (file) => h('a', { href: receiptHref(file), target: '_blank', rel: 'noopener' }, file.name);
const folderNote = (file) => (file.folderPath ? ` (${file.folderPath})` : '');

/** ctx = { api, google, navigate, params: { m?, ar?, kategori?, visa? }, today } */
export async function render(el, { api, google, navigate, params, today }) {
  const period = periodOf(params, today);
  const category = params.kategori ?? '';
  let focusFix = params.visa === 'att-ratta';

  const body = h('div', { class: 'zb-exp__body', 'data-state': 'loading' });
  const monthSelect = h('select', { name: 'manad', onchange: go },
    h('option', { value: '' }, 'Hela året'),
    Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1).padStart(2, '0') }, capitalize(monthName(i + 1)))));
  monthSelect.value = period.month ? period.month.slice(5) : '';
  const yearSelect = h('select', { name: 'ar', onchange: go });
  const reload = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => busy(reload, load, 'Läser…') },
    'Läs om från Drive');
  fillYears([]);

  const root = h('div', { class: 'zb-dash zb-exp' },
    h('h1', { class: 'zb-h2' }, 'Kostnader'),
    h('div', { class: 'zb-exp__toolbar' }, field('Månad', monthSelect), field('År', yearSelect), reload),
    body);
  el.replaceChildren(root);

  function fillYears(rows) {
    const years = new Set([period.year, today.slice(0, 4)]);
    for (const row of rows) if (row.date) years.add(row.date.slice(0, 4));
    yearSelect.replaceChildren(...[...years].sort().reverse().map((y) => h('option', { value: y }, y)));
    yearSelect.value = period.year;
  }

  function go() {
    const next = monthSelect.value ? { year: yearSelect.value, month: `${yearSelect.value}-${monthSelect.value}` }
      : { year: yearSelect.value, month: null };
    navigate(hrefFor(next, category));
  }

  async function load() {
    body.dataset.state = 'loading';
    body.replaceChildren(h('p', { class: 'zb-body zb-exp__loading', role: 'status' }, 'Hämtar kostnader från Drive…'));
    let result;
    try {
      result = await loadExpenses(api, google, today);
    } catch (err) {
      console.error('Kostnader gick inte att läsa', err);
      result = { status: 'failed' };
    }
    if (!root.isConnected) return;
    body.replaceChildren(...view(result));
    body.dataset.state = result.status;
    if (focusFix && result.status === 'ok') {
      focusFix = false;
      showFix();
    }
  }

  /** Flyttar fokus till Att rätta, om sektionen finns. */
  function showFix() {
    const section = body.querySelector('#att-ratta');
    section?.scrollIntoView({ block: 'start' });
    section?.focus({ preventScroll: true });
  }

  /** Meddelande och en knapp som ansluter Drive eller försöker igen. Ett misslyckat försök visas under knappen. */
  function stateBox(message, { connect, error }) {
    const failure = h('div', { class: 'zb-exp__failure' });
    const button = h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: async () => {
      clearError(failure);
      if (!connect) return void (await busy(button, load, 'Läser…'));
      try {
        await busy(button, () => google.connect(), 'Ansluter…');
      } catch (err) {
        return void showError(failure, err instanceof GoogleError ? err.message : 'Något gick fel. Försök igen.');
      }
      await load();
    } }, connect ? 'Anslut Drive' : 'Försök igen');
    if (connect) google.preload(); // så att Googles fönster kan öppnas direkt i klicket
    return h('div', { class: 'zb-exp__state' },
      error ? h('div', { class: 'zb-error', role: 'alert' }, message) : h('p', { class: 'zb-body' }, message),
      h('div', { class: 'zb-form__actions' }, button), failure);
  }

  function view(result) {
    switch (result.status) {
      case 'failed':
        return [stateBox('Något gick fel. Försök igen.', { connect: false, error: true })];
      case 'not_configured':
        if (result.missing.length === 1 && result.missing[0] === 'google') {
          return [h('p', { class: 'zb-body' }, 'Google-inloggningen är inte inställd än. ', h('a', { href: '#/installningar' }, 'Se Inställningar'), '.')];
        }
        return [h('p', { class: 'zb-body' }, 'Välj kalkylarket och kvittomappen i ', h('a', { href: '#/installningar' }, 'Inställningar'), '.')];
      case 'not_connected':
        return [stateBox('Anslut Drive för att se kostnader.', { connect: true })];
      case 'missing_headers':
        return [h('div', { class: 'zb-error', role: 'alert' },
          `Fliken Kostnader saknar rubrikerna: ${result.missingHeaders.join(', ')}.`)];
      case 'error':
        return [stateBox(result.error.message, { connect: CONNECT_CODES.has(result.error.code), error: true })];
      default:
        fillYears(result.rows);
        return draw(result);
    }
  }

  function draw({ rows, unmatchedReceipts }) {
    const filter = period.month ? { month: period.month } : { year: period.year };
    const shown = rows.filter((r) => inPeriod(r, { ...filter, category }))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.rowNumber - a.rowNumber));
    const fix = rows.filter((r) => r.flags.length > 0);
    const totals = expenseTotals(rows, { ...filter, category });
    const skipped = shown.filter((r) => r.flags.some((c) => FLAG_TEXT[c].severity === 'error')).length;

    const parts = [];
    if (fix.length > 0) parts.push(fixSection(fix));
    if (category) {
      parts.push(h('p', { class: 'zb-body zb-exp__filter' }, `Kategori: ${category} `,
        h('a', { href: hrefFor(period) }, 'Visa alla kategorier')));
    }
    if (shown.length === 0) {
      parts.push(h('p', { class: 'zb-body zb-dash__empty' },
        `Inga kostnader i ${periodText(period)}${category ? ` med kategorin ${category}` : ''}.`));
    } else {
      parts.push(summary(totals, skipped), categories(byCategory(rows, filter)), section('Kostnadsrader', table(shown)));
    }
    parts.push(section('Kvitton utan rad', unmatchedReceipts.length > 0 ? unmatchedTable(unmatchedReceipts)
      : h('p', { class: 'zb-body zb-dash__empty' }, 'Alla kvitton i mappen har en rad.')));
    return parts;
  }

  function summary(totals, skipped) {
    const cell = (title, ore) => h('article', { class: 'zb-card zb-dash__card zb-exp__sum' },
      h('span', { class: 'zb-label zb-dash__cardtitle' }, title), h('span', { class: 'zb-dash__value' }, formatKronor(ore)));
    return h('div', { class: 'zb-exp__summary' },
      h('div', { class: 'zb-dash__cards' }, cell('Inkl. moms', totals.inclOre), cell('Moms', totals.vatOre),
        cell('Exkl. moms', totals.exOre)),
      h('p', { class: 'zb-body zb-exp__count' }, count(totals.count)),
      skipped > 0 ? h('p', { class: 'zb-body zb-exp__count' },
        h('a', { href: '#att-ratta', onclick: (event) => {
          event.preventDefault(); // ankaret får inte byta sida i adressen
          showFix();
        } }, `${skipped} ${skipped === 1 ? 'rad räknas' : 'rader räknas'} inte – se Att rätta`)) : null);
  }

  function categories(list) {
    return section('Per kategori', list.length === 0 ? h('p', { class: 'zb-body zb-dash__empty' }, 'Ingen kategori har kostnader.')
      : h('div', { class: 'zb-dash__tablewrap' }, h('table', { class: 'zb-dash__table zb-exp__table' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Kategori'), h('th', { scope: 'col', class: 'zb-num' }, 'Exkl. moms'))),
        h('tbody', {}, list.map((c) => h('tr', {},
          h('th', { scope: 'row' }, h('a', { href: hrefFor(period, c.category), 'aria-current': c.category === category ? 'true' : null }, c.category)),
          h('td', { class: 'zb-num', 'data-label': 'Exkl. moms' }, formatKronor(c.exOre))))))));
  }

  return load();
}

/** Rader med fel eller varningar, hela arket: också de utan datum, som annars skulle falla bort tyst. */
function fixSection(rows) {
  return h('section', { class: 'zb-dash__section zb-exp__fix', id: 'att-ratta', tabindex: '-1', 'aria-labelledby': 'zb-exp-att-ratta' },
    h('h2', { class: 'zb-h3', id: 'zb-exp-att-ratta' }, 'Att rätta'),
    h('ul', { class: 'zb-exp__fixlist' }, rows.map((r) => h('li', {},
      h('strong', {}, `Rad ${r.rowNumber}`), ' ', r.supplier || 'Utan leverantör', ' ',
      r.flags.map((code) => [flagChip(code), ' '])))));
}

function section(title, content) {
  const id = `zb-exp-${title.toLowerCase().replace(/[^a-zåäö]+/g, '-')}`;
  return h('section', { class: 'zb-dash__section', 'aria-labelledby': id }, h('h2', { class: 'zb-h3', id }, title), content);
}

/** En cell vars innehåll överstryks när raden har fel (CSS: .zb-exp__row--error .zb-exp__val). */
const cell = (label, content, className = null) => h('td', { class: className, 'data-label': label }, h('span', { class: 'zb-exp__val' }, content));

function receiptCell(row) {
  if (row.receiptMatches.length === 0) return row.receipt || '–';
  return row.receiptMatches.map((file, i) => h('span', { class: 'zb-exp__file' }, i > 0 ? h('br') : null, receiptLink(file), folderNote(file)));
}

function table(rows) {
  const head = ['Datum', 'Leverantör', 'Kategori', 'Inkl. moms', 'Moms', 'Exkl. moms', 'Kvitto', 'Rad'];
  const numeric = new Set(['Inkl. moms', 'Moms', 'Exkl. moms']);
  return h('div', { class: 'zb-dash__tablewrap' },
    h('table', { class: 'zb-dash__table zb-exp__table zb-exp__main' },
      h('thead', {}, h('tr', {}, head.map((text) => h('th', { scope: 'col', class: numeric.has(text) ? 'zb-num' : null }, text)))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.flags.some((c) => FLAG_TEXT[c].severity === 'error') ? 'zb-exp__row--error' : null },
        cell('Datum', r.date),
        h('td', { class: 'zb-exp__supplier', 'data-label': 'Leverantör' }, h('span', { class: 'zb-exp__val' }, r.supplier),
          r.flags.length > 0 ? h('div', { class: 'zb-exp__flags' }, r.flags.map((code) => [flagChip(code), ' '])) : null),
        cell('Kategori', r.category),
        cell('Inkl. moms', money(r.amountInclOre), 'zb-num'),
        cell('Moms', money(r.vatOre), 'zb-num'),
        cell('Exkl. moms', money(r.exVatOre), 'zb-num'),
        cell('Kvitto', receiptCell(r), 'zb-exp__receipt'),
        cell('Rad', String(r.rowNumber)))))));
}

function unmatchedTable(files) {
  return h('div', { class: 'zb-dash__tablewrap' },
    h('table', { class: 'zb-dash__table zb-exp__table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Kvitto'), h('th', { scope: 'col' }, 'Mapp'))),
      h('tbody', {}, files.map((f) => h('tr', {},
        h('td', { 'data-label': 'Kvitto', class: 'zb-exp__receipt' }, receiptLink(f)),
        h('td', { 'data-label': 'Mapp' }, f.folderPath || '–'))))));
}
