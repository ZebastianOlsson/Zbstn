// Moms: rutorna i momsdeklarationen för ett kalenderår (eller räkenskapsår, när det är inställt), och en tabell per månad. Siffrorna räknas i core/vat.js.
// Fakturorna kommer från databasen och ritas först. Kostnaderna läses från Drive efteråt, och utan dem visas
// aldrig ruta 21, 22, 30, 48 eller 49 (driveState säger i stället vad som saknas).
import { h, busy } from '../ui.js';
import { formatKronor, monthName } from '../core/format.js';
import { vatReport } from '../core/vat.js';
import { loadExpenses } from '../expenseData.js';
import { readFiscalSetting } from '../fiscalData.js';
import { fiscalYearOf, fiscalYearsUntil } from '../core/fiscalYear.js';
import { driveState } from './driveState.js';

const YEAR = /^[0-9]{4}$/;
const READING = 'Läser kostnader från Drive…';
const FOOTER = 'Underlag – stäm av med din redovisningskonsult innan du lämnar momsdeklarationen.';
const INVOICE_SELECT = 'select=id,status,invoice_date,amount_ex_vat_ore,vat_ore&order=id';

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** ctx = { api, google, navigate, params: { ar? }, today }. ar är året, eller året som räkenskapsåret slutar i. */
export async function render(el, ctx) {
  const { api, google, navigate, params, today } = ctx;
  // Sätts om när räkenskapsåret är läst (usePeriod), innan något ritas.
  let year = YEAR.test(params.ar ?? '') ? params.ar : today.slice(0, 4);
  let period = fiscalYearOf(null, `${year}-12-31`);
  let fiscalSetting = null;
  let invoicesHref = `#/fakturor?fakturaar=${year}`;
  let costsHref = `#/kostnader?ar=${year}`;

  /** Räkenskapsåret som slutar i ar, annars det innevarande. */
  function usePeriod(setting) {
    if (setting === null) return;
    fiscalSetting = setting;
    const wanted = YEAR.test(params.ar ?? '') ? Number(params.ar) : null;
    period = fiscalYearsUntil(setting, `${wanted ?? 1}-12-31`).find((fy) => fy.endYear === wanted) ?? fiscalYearOf(setting, today);
    year = String(period.endYear);
    const from = period.first ? '' : period.start;
    invoicesHref = `#/fakturor?${from ? `fakturafran=${from}&` : ''}fakturatill=${period.to}`;
    costsHref = `#/kostnader?${from ? `fran=${from}&` : ''}till=${period.to}`;
  }

  const yearSelect = h('select', { id: 'moms-ar', name: 'ar', onchange: () => navigate(`#/moms?ar=${yearSelect.value}`) });
  const reload = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', hidden: true, onclick: () => busy(reload, readCosts, 'Läser…') }, 'Läs om från Drive');
  const body = h('div', { class: 'zb-exp__body' });
  const root = h('div', { class: 'zb-dash zb-vat', 'data-state': 'loading' },
    h('h1', { class: 'zb-h2' }, 'Moms'),
    h('div', { class: 'zb-exp__toolbar' }, h('div', { class: 'zb-field' }, h('label', { for: 'moms-ar' }, 'År'), yearSelect), reload),
    body);
  el.replaceChildren(root);
  fillYears([]);

  function fillYears(dates) {
    if (fiscalSetting !== null) {
      const last = dates.reduce((max, d) => (typeof d === 'string' && d > max ? d : max), today > period.to ? today : period.to);
      yearSelect.replaceChildren(...fiscalYearsUntil(fiscalSetting, last).reverse()
        .map((fy) => h('option', { value: String(fy.endYear) }, fy.label)));
      yearSelect.value = year;
      return;
    }
    const years = new Set([year, today.slice(0, 4)]);
    for (const date of dates) if (typeof date === 'string' && YEAR.test(date.slice(0, 4))) years.add(date.slice(0, 4));
    yearSelect.replaceChildren(...[...years].sort().reverse().map((y) => h('option', { value: y }, y)));
    yearSelect.value = year;
  }

  let invoices;
  try {
    let fiscal;
    [invoices, fiscal] = await Promise.all([api.selectAll('invoice_list', INVOICE_SELECT), readFiscalSetting(api)]);
    usePeriod(fiscal.setting);
  } catch (err) {
    if (!root.isConnected) return;
    root.dataset.state = 'error';
    body.replaceChildren(h('div', { class: 'zb-error', role: 'alert' }, 'Fakturorna gick inte att hämta. ',
      h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => render(el, ctx) }, 'Försök igen')));
    console.error('Fakturorna gick inte att hämta', err);
    return;
  }
  if (!root.isConnected) return;
  fillYears(invoices.map((inv) => inv.invoice_date));

  /** Radens ruta, text och belopp. link null ger ett belopp utan länk (ruta 49). */
  const boxRow = (box, label, ore, link) => h('tr', { 'data-box': box },
    h('th', { scope: 'row' }, `Ruta ${box}`),
    h('td', { 'data-label': 'Beskrivning' }, label),
    h('td', { class: 'zb-num', 'data-label': 'Belopp' }, link ? h('a', { href: link }, formatKronor(ore)) : formatKronor(ore)));

  function boxes(report) {
    const rows = [
      boxRow('05', 'Momspliktig försäljning', report.box05, invoicesHref),
      boxRow('10', 'Utgående moms 25 %', report.box10, invoicesHref),
    ];
    if (report.box48 !== null) { // bara när kostnaderna är lästa är de andra rutorna räknade
      if (report.box21 !== 0) rows.push(boxRow('21', 'Tjänster köpta från annat EU-land', report.box21, costsHref));
      if (report.box22 !== 0) rows.push(boxRow('22', 'Tjänster köpta från land utanför EU', report.box22, costsHref));
      if (report.box30 !== 0) rows.push(boxRow('30', 'Utgående moms på tjänsteköp från utlandet', report.box30, costsHref));
      rows.push(boxRow('48', 'Ingående moms att dra av', report.box48, costsHref));
      const refund = report.box49 < 0;
      rows.push(boxRow('49', refund ? 'Moms att få tillbaka' : 'Moms att betala', refund ? -report.box49 : report.box49, null));
    }
    return h('div', { class: 'zb-dash__tablewrap' }, h('table', { class: 'zb-dash__table zb-exp__table zb-vat__boxes' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Ruta'), h('th', { scope: 'col' }, 'Beskrivning'), h('th', { scope: 'col', class: 'zb-num' }, 'Belopp'))),
      h('tbody', {}, rows)));
  }

  /** Månadstabellen: bara när kostnaderna är lästa, annars vore Utgående moms ofullständig. */
  function monthsTable(report) {
    const head = ['Månad', 'Utgående moms', 'Ingående moms', 'Netto'];
    return h('section', { class: 'zb-dash__section', 'aria-labelledby': 'zb-vat-manader' },
      h('h2', { class: 'zb-h3', id: 'zb-vat-manader' }, 'Per månad'),
      h('div', { class: 'zb-dash__tablewrap' }, h('table', { class: 'zb-dash__table zb-exp__table zb-vat__months' },
        h('thead', {}, h('tr', {}, head.map((text, i) => h('th', { scope: 'col', class: i > 0 ? 'zb-num' : null }, text)))),
        h('tbody', {}, report.months.map((m) => h('tr', {},
          h('th', { scope: 'row', 'data-label': 'Månad' }, `${capitalize(monthName(Number(m.month.slice(5, 7))))}${period.calendar ? '' : ` ${m.month.slice(0, 4)}`}`),
          h('td', { class: 'zb-num', 'data-label': 'Utgående moms' }, formatKronor(m.outOre)),
          h('td', { class: 'zb-num', 'data-label': 'Ingående moms' }, formatKronor(m.inOre)),
          h('td', { class: 'zb-num', 'data-label': 'Netto' }, formatKronor(m.netOre))))))));
  }

  /** Hela sidan. rows är null och driveBox ett element när kostnaderna inte är lästa (lästa: rows, ingen driveBox). */
  function draw(rows, driveBox) {
    const report = vatReport(invoices, rows, period);
    const skipped = report.skipped ?? 0;
    body.replaceChildren(...[
      h('section', { class: 'zb-dash__section', 'aria-labelledby': 'zb-vat-rutor' },
        h('h2', { class: 'zb-h3', id: 'zb-vat-rutor' }, `Momsdeklaration ${period.label}`), boxes(report)),
      skipped > 0 ? h('p', { class: 'zb-body zb-exp__count zb-vat__skipped' },
        h('a', { href: `${costsHref}&visa=att-ratta` }, `${skipped} ${skipped === 1 ? 'kostnadsrad räknas' : 'kostnadsrader räknas'} inte – se Att rätta`)) : null,
      driveBox ?? monthsTable(report),
      h('p', { class: 'zb-small zb-vat__footer' }, FOOTER)].filter(Boolean));
  }

  let reads = 0;
  async function readCosts() {
    const mine = ++reads;
    root.dataset.costs = 'loading';
    draw(null, h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, READING));
    let result;
    try {
      result = await loadExpenses(api, google, today);
    } catch (err) {
      console.error('Kostnaderna gick inte att läsa', err);
      result = { status: 'failed' };
    }
    if (mine !== reads || !root.isConnected) return; // en nyare läsning gäller
    if (result.status === 'ok') {
      try {
        fillYears([...invoices.map((inv) => inv.invoice_date), ...result.rows.map((r) => r.date)]);
        draw(result.rows, null);
      } catch (err) {
        console.error('Kostnaderna gick inte att visa', err);
        result = { status: 'failed' };
      }
    }
    if (result.status !== 'ok') {
      draw(null, h('div', { class: 'zb-card zb-dash__drive' }, driveState(result, {
        google, reload: readCosts, connectText: 'Anslut Drive för att räkna in kostnaderna i momsen.',
      })));
    }
    reload.hidden = false;
    root.dataset.costs = result.status;
  }

  root.dataset.state = 'ready';
  readCosts(); // sidan väntar inte på Google
}
