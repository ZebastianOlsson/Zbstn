// Översikt: startsidan med Att göra, kort, två tabeller och tre diagram (hopfällda från början). Siffrorna kommer från core/dashboard.js och, för
// kostnader och resultat, core/result.js. Varje siffra länkar till de poster den räknats fram ur (Tid, Fakturor,
// Ny faktura eller Kostnader, filtrerat i adressen). Kostnaderna läses från Drive när databasens del är ritad.
import { h, showError, errorText } from '../ui.js';
import { formatHours, formatKronor, monthName } from '../core/format.js';
import { dashboardCards, toInvoice, weeklyHours, monthlyHours, perCustomer } from '../core/dashboard.js';
import { previousMonth } from '../core/invoice.js';
import { resultByMonth, resultCards } from '../core/result.js';
import { loadDashboard } from '../dashboardData.js';
import { loadTasks } from '../taskData.js';
import { ownTasks, timelineTodo } from '../core/timeline.js';
import { loadExpenses } from '../expenseData.js';
import { loadDiary } from '../diaryData.js';
import { barChart } from './charts.js';
import { driveState } from './driveState.js';
import { moneySection, calendarSection, forecastSection } from './dashboardCompany.js';
import { assignmentsSection } from './dashboardAssignments.js';
import { todoSection } from './dashboardTodo.js';
import { fiscalYearOf } from '../core/fiscalYear.js';

const NO_TIME = 'Ingen tid registrerad än.';
const BILLED = { key: 'billed', label: 'Fakturerad', cssVar: '--zb-chart-billed' };
const NOT_BILLED = { key: 'notBilled', label: 'Ej fakturerad (även utkast)', cssVar: '--zb-chart-unbilled' };
const HOURS = { key: 'minutes', label: 'Timmar', cssVar: '--zb-green' };
const REVENUE = { key: 'revenue', label: 'Intäkter', cssVar: '--zb-chart-revenue' };
const COSTS = { key: 'costs', label: 'Kostnader', cssVar: '--zb-chart-costs' };
const RESULT_CHART = 'Intäkter och kostnader per månad i år';
const RESULT_CHART_FISCAL = 'Intäkter och kostnader per månad, räkenskapsåret';
const CHARTS_KEY = 'zb.charts'; // 'open' när ägaren har fällt ut diagrammen
const connectTextFor = (hasTimeline) => 'Drive är inte anslutet, så det här visas inte: kostnader och resultat, Pengar i bolaget, '
  + `${hasTimeline ? 'Prognos och mål' : 'Prognos och mål, Kommande datum'} och Uppdrag. Anslutningen gäller ungefär en timme i taget.`;
const EXPIRED = new Set(['not_connected', 'expired', 'denied', 'popup']); // Drive behöver anslutas igen
const ALSO_MISSING = 'Pengar i bolaget och Prognos och mål visas inte heller, eftersom de räknar med kostnaderna.';
const READING = 'Läser kostnader från Drive…';

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const monthText = (month) => `${monthName(Number(month.slice(5, 7)))} ${month.slice(0, 4)}`;
const tidHref = (month, kund = null, status = null) => {
  const query = new URLSearchParams({ m: month });
  if (kund != null) query.set('kund', String(kund));
  if (status) query.set('status', status);
  return `#/tid?${query}`;
};
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Ett tal med enhet som inte bryts mellan talet och enheten. */
const nowrap = (text) => h('span', { class: 'zb-dash__nowrap' }, text);

/** ctx = { api, google, today } */
export async function render(el, { api, google, today }) {
  const root = h('div', { class: 'zb-dash', 'data-state': 'loading' });
  el.replaceChildren(root);
  const heading = () => h('h1', { class: 'zb-h2' }, 'Översikt');

  async function load() {
    root.dataset.state = 'loading';
    root.replaceChildren(heading(), h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, 'Hämtar tid och fakturor…'));
    let data;
    try {
      const [base, { rows: taskRows }] = await Promise.all([loadDashboard(api), loadTasks(api)]);
      // Finns det egna uppgifter i tidslinjen ersätter de fliken Bolagskalender.
      const timeline = ownTasks(taskRows).length === 0 ? null : timelineTodo(taskRows, base.fiscalSetting, today);
      data = { ...base, timeline };
    } catch (err) {
      if (!root.isConnected) return;
      root.replaceChildren(heading());
      const box = showError(root, errorText(err));
      box.append(' ', h('button', { type: 'button', class: 'zb-btn zb-btn--ghost zb-dash__retry', onclick: load }, 'Försök igen'));
      root.dataset.state = 'error';
      return;
    }
    if (!root.isConnected) return;
    const holders = draw(root, data, today);
    const shared = { entries: data.entries, today, api, google };
    const readCompany = () => {
      if (data.timeline === null) calendarSection(holders.calendar, { ...shared, onResult: holders.todo.setCalendar })
        .catch((err) => console.error('Kalendern gick inte att visa', err));
      assignmentsSection(holders.assignments, { ...shared, onResult: holders.todo.setAssignments })
        .catch((err) => console.error('Uppdragen gick inte att visa', err));
    };
    root.dataset.state = 'ready';
    readCosts(holders, data, readCompany); // Översikt väntar inte på Google
    readDiary();
    readCompany();
  }

  /**
   * Raden "N nya dagar i dagboken – Importera" under rubriken, bara när Dagbok har dagar som appen saknar. Allt
   * annat (inte ansluten, fel, saknade rubriker, inga nya dagar) ger ingen rad. Inget utrymme reserveras medan
   * den läses, så sidan flyttas en rad när den kommer. Länken hämtar i Import men importerar inget.
   */
  let diaryRead = 0;
  async function readDiary() {
    const mine = ++diaryRead;
    root.dataset.diary = 'loading';
    let n = 0;
    try {
      const result = await loadDiary(api, google);
      if (result.status === 'ok') n = result.newCount;
    } catch (err) {
      console.error('Dagboken gick inte att läsa', err);
    }
    if (mine !== diaryRead || !root.isConnected) return; // en nyare läsning gäller
    // Idempotent: en gammal rad ersätts, och tas bort när den nya läsningen inte visar några nya dagar.
    root.querySelector('.zb-dash__diary')?.remove();
    const title = root.querySelector('h1');
    if (n > 0 && title) {
      title.after(h('p', { class: 'zb-body zb-dash__diary' },
        h('a', { href: '#/tid/import?hamta=1' }, `${n} ${n === 1 ? 'ny dag' : 'nya dagar'} i dagboken – Importera`)));
    }
    root.dataset.diary = n > 0 ? 'shown' : 'none';
  }

  /**
   * Kostnaderna från Drive, i raden under korten och i diagrammet. Utan dem visas aldrig ett resultat, utan en
   * ruta som säger vad som saknas (driveState).
   */
  async function readCosts(holders, data, readCompany) {
    const { invoices, entries, fiscalSetting } = data;
    const { costs, chart, money, forecast } = holders;
    for (const [holder, key] of [[money, 'money'], [forecast, 'forecast']]) {
      holder.hidden = true;
      holder.replaceChildren();
      delete holder.dataset[key];
      delete holder.dataset.goals;
    }
    root.dataset.costs = 'loading';
    costs.replaceChildren(h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, READING));
    chart.replaceChildren(h('p', { class: 'zb-body zb-dash__loading' }, READING));
    let result;
    try {
      result = await loadExpenses(api, google, today);
    } catch (err) {
      console.error('Kostnaderna gick inte att läsa', err);
      result = { status: 'failed' };
    }
    if (!costs.isConnected) return;
    if (result.status === 'ok') {
      try {
        drawCosts(holders, invoices, result.rows, today, fiscalYearOf(fiscalSetting, today));
        moneySection(money, { invoices, expenseRows: result.rows, today, fiscalSetting, api, google }); // ritar själv, väntas inte på
        forecastSection(forecast, { entries, invoices, expenseRows: result.rows, today, fiscalSetting, api, google })
          .catch((err) => console.error('Prognosen gick inte att visa', err)); // likadant
      } catch (err) {
        console.error('Kostnaderna gick inte att visa', err);
        result = { status: 'failed' };
      }
    }
    if (result.status !== 'ok') {
      const reload = () => {
        readDiary();
        readCompany();
        return readCosts(holders, data, readCompany);
      };
      const connectText = connectTextFor(data.timeline !== null);
      const box = (alert, message, note = null) => h('div', { class: 'zb-card zb-dash__drive' },
        driveState(result, { google, reload, connectText: message, alert }), note === null ? null : h('p', { class: 'zb-small zb-dash__sub' }, note));
      // Rutan säger vad som saknas på sidan, så att avsnitten inte försvinner utan förklaring.
      const note = result.status === 'not_connected' || result.status === 'not_configured' ? null
        : result.status === 'error' && EXPIRED.has(result.error.code) ? connectText : ALSO_MISSING;
      costs.replaceChildren(box(true, connectText, note));
      chart.replaceChildren(box(false, 'Anslut Drive för att se kostnader och resultat.')); // samma läge en gång till, utan att läsas upp igen
    }
    root.dataset.costs = result.status;
  }
  await load();
}

/**
 * Korten Kostnader i år och Resultat i år, och diagrammet med intäkter och kostnader per månad. Är räkenskapsåret inte
 * ett kalenderår gäller allt räkenskapsåret, och länkarna har dess datum. Det första året saknar startdatum i länken,
 * eftersom allt som är äldre räknas dit.
 */
function drawCosts({ costs, chart }, invoices, rows, today, fiscalYear) {
  const c = resultCards(invoices, rows, today, fiscalYear);
  const { calendar, label } = fiscalYear;
  const inYear = calendar ? 'i år' : 'räkenskapsåret';
  const from = fiscalYear.first ? '' : fiscalYear.start;
  const costsHref = calendar ? `#/kostnader?ar=${label}` : `#/kostnader?${from ? `fran=${from}&` : ''}till=${fiscalYear.to}`;
  const revenueHref = calendar ? `#/fakturor?fakturaar=${label}` : `#/fakturor?${from ? `fakturafran=${from}&` : ''}fakturatill=${fiscalYear.to}`;
  const chartTitle = calendar ? RESULT_CHART : RESULT_CHART_FISCAL;
  const exVat = [calendar ? null : label, 'exkl. moms'].filter(Boolean);
  costs.replaceChildren(h('div', { class: 'zb-dash__cards' },
    card({
      title: `Kostnader ${inYear}`, href: costsHref, value: formatKronor(c.costYearOre), lines: exVat,
      extras: c.errorCount > 0
        ? [extraLink(`${costsHref}&visa=att-ratta`, `${count(c.errorCount, 'rad behöver', 'rader behöver')} rättas`)] : [],
    }),
    // Resultatet är en skillnad och länkar inte självt; dess två delar länkar till sina rader.
    h('article', { class: 'zb-card zb-dash__card' },
      h('span', { class: 'zb-label zb-dash__cardtitle' }, `Resultat ${inYear}`),
      h('span', { class: 'zb-dash__value' }, formatKronor(c.resultYearOre)),
      exVat.map((line) => h('span', { class: 'zb-small zb-dash__sub' }, line)),
      h('span', { class: 'zb-small zb-dash__sub zb-dash__parts' },
        h('a', { href: revenueHref }, 'Intäkter ', nowrap(formatKronor(c.revenueYearOre))),
        ' · ',
        h('a', { href: costsHref }, 'Kostnader ', nowrap(formatKronor(c.costYearOre)))))));

  const holder = h('div', { class: 'zb-dash__chart' });
  chart.replaceChildren(chartCard(holder));
  holder.append(barChart({
    title: chartTitle, layout: 'grouped', series: [REVENUE, COSTS], formatValue: formatKronor, categoryLabel: 'Månad',
    noteLabel: 'Resultat', unit: 100, width: holder.clientWidth,
    bars: resultByMonth(invoices, rows, today, fiscalYear).map((m) => {
      const name = monthName(Number(m.month.slice(5, 7)));
      const tick = name.slice(0, 3);
      return {
        // Etiketten är bredare än månadens grupp och kan hamna över grannen, så den säger själv vilken månad det är.
        label: calendar ? capitalize(name) : `${capitalize(name)} ${m.month.slice(0, 4)}`, tick, note: `Resultat ${tick} ${formatKronor(m.resultOre)}`, noteValue: m.resultOre,
        segments: [
          { series: REVENUE.key, value: m.revenueOre, href: `#/fakturor?fakturamanad=${m.month}` },
          { series: COSTS.key, value: m.costOre, href: `#/kostnader?m=${m.month}` },
        ],
      };
    }),
  }));
}

/** Ritar databasens del. Svarar med platserna där kostnaderna och resultatdiagrammet ritas när Drive lästs. */
function draw(root, { entries, invoices, fiscalSetting, timeline }, today) {
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const c = dashboardCards(entries, invoices, today);
  const hasTime = entries.length > 0;

  const billingSection = h('section', { class: 'zb-dash__section', id: 'att-fakturera', tabindex: '-1', 'aria-labelledby': 'zb-dash-att-fakturera' },
    h('h2', { class: 'zb-h3', id: 'zb-dash-att-fakturera' }, 'Att fakturera'),
    toInvoiceTable(toInvoice(entries)));

  const toBilling = (event) => {
    event.preventDefault(); // ankaret får inte byta sida i adressen
    billingSection.scrollIntoView({ block: 'start' });
    billingSection.focus({ preventScroll: true });
  };

  // Jämförelserna har egna länkar: förra veckan till den månad där veckans torsdag ligger (där Tid visar veckan),
  // förra månaden till förra månaden.
  const [prevWeek] = weeklyHours(entries, today, 2);
  const prevMonth = previousMonth(today).from.slice(0, 7);
  const cards = h('div', { class: 'zb-dash__cards' },
    card({
      title: 'Denna vecka', href: tidHref(month), value: formatHours(c.weekMinutes),
      extras: [extraLink(tidHref(prevWeek.month), ['förra veckan: ', nowrap(formatHours(c.prevWeekMinutes))])],
    }),
    card({
      title: 'Denna månad', href: tidHref(month), value: formatHours(c.monthMinutes),
      extras: [extraLink(tidHref(prevMonth), ['förra månaden: ', nowrap(formatHours(c.prevMonthMinutes))])],
    }),
    card({
      title: 'Ofakturerat', href: '#att-fakturera', onclick: toBilling,
      value: formatHours(c.unbilledMinutes), lines: [[nowrap(formatKronor(c.unbilledOre)), ' exkl. moms']],
      extras: c.draftMinutes > 0 ? [extraLink('#/fakturor?status=draft', `I utkast: ${formatHours(c.draftMinutes)}`)] : [],
    }),
    card({
      title: 'Obetalt', href: '#/fakturor?status=unpaid', value: formatKronor(c.unpaidOre),
      lines: ['inkl. moms', count(c.overdueCount, 'förfallen', 'förfallna')],
    }),
    card({ title: 'Betalt i år', href: `#/fakturor?betald=${year}`, value: formatKronor(c.paidThisYearOre), lines: ['inkl. moms'] }),
    card({
      title: 'Snitt per arbetsdag', href: tidHref(month), value: formatHours(c.monthAverageMinutes),
      lines: [`${count(c.monthWorkedDays, 'dag', 'dagar')} denna månad`],
    }));

  const weeklyHolder = h('div', { class: 'zb-dash__chart' });
  const monthlyHolder = h('div', { class: 'zb-dash__chart' });
  const customers = perCustomer(entries, invoices, today);
  const todo = todoSection({ entries, invoices, today, timeline });
  const holders = {
    todo,
    costs: h('div', { class: 'zb-dash__costs', role: 'region', 'aria-label': 'Kostnader och resultat' }),
    chart: h('div', { class: 'zb-dash__resultchart' }),
    money: h('section', { class: 'zb-dash__section zb-dash__money', 'aria-labelledby': 'zb-dash-pengar-i-bolaget', hidden: true }),
    forecast: h('section', { class: 'zb-dash__section zb-dash__forecast', 'aria-labelledby': 'zb-dash-prognos-och-mal', hidden: true }),
    calendar: h('section', { class: 'zb-dash__section zb-dash__calendar', 'aria-labelledby': 'zb-dash-kommande-datum', hidden: true }),
    assignments: h('section', { class: 'zb-dash__section zb-dash__assignments', 'aria-labelledby': 'zb-dash-uppdrag', hidden: true }),
  };

  root.replaceChildren(
    h('h1', { class: 'zb-h2' }, 'Översikt'),
    todo.el,
    cards,
    holders.costs,
    holders.money,
    holders.forecast,
    holders.calendar,
    holders.assignments,
    billingSection,
    section('Per kund', customers.length > 0 ? customerTable(customers, month, toBilling) : empty(NO_TIME), 'zb-dash__customers'),
    chartsSection(
      section('Timmar per vecka', hasTime ? chartCard(weeklyHolder) : empty(NO_TIME)),
      section('Timmar per månad i år', hasTime ? chartCard(monthlyHolder) : empty(NO_TIME)),
      section(fiscalYearOf(fiscalSetting, today).calendar ? RESULT_CHART : RESULT_CHART_FISCAL, holders.chart)));

  if (!hasTime) return holders;
  // Diagrammen ritas när de ligger på sidan, så att de får sin verkliga bredd från början.
  weeklyHolder.append(barChart({
    title: 'Timmar per vecka', series: [HOURS], formatValue: formatHours, ariaUnit: 'Timmar', categoryLabel: 'Vecka', unit: 60,
    width: weeklyHolder.clientWidth,
    bars: weeklyHours(entries, today).map((w) => ({
      label: `Vecka ${w.week.week}`, tick: String(w.week.week), href: tidHref(w.month),
      segments: [{ series: HOURS.key, value: w.minutes }],
    })),
  }));
  monthlyHolder.append(barChart({
    title: 'Timmar per månad i år', series: [BILLED, NOT_BILLED], formatValue: formatHours, categoryLabel: 'Månad', unit: 60,
    width: monthlyHolder.clientWidth,
    bars: monthlyHours(entries, today).map((m) => {
      const name = monthName(Number(m.month.slice(5, 7)));
      return {
        label: capitalize(name), tick: name.slice(0, 3), href: tidHref(m.month),
        segments: [{ series: BILLED.key, value: m.billedMinutes }, { series: NOT_BILLED.key, value: m.notBilledMinutes }],
      };
    }),
  }));
  return holders;
}

/**
 * Diagrammen, hopfällda från början så att sidan blir kort. Valet sparas i webbläsaren. Ett diagram som ritas
 * hopfällt får sin rätta bredd när det fälls ut (barChart följer bredden).
 */
function chartsSection(...sections) {
  let open = false;
  try { open = localStorage.getItem(CHARTS_KEY) === 'open'; } catch { /* valet sparas inte */ }
  const details = h('details', { class: 'zb-dash__charts', open, ontoggle: () => {
    try { localStorage.setItem(CHARTS_KEY, details.open ? 'open' : 'closed'); } catch { /* valet sparas inte */ }
  } }, h('summary', { class: 'zb-h3' }, 'Diagram'), h('div', { class: 'zb-dash__chartslist' }, sections));
  return details;
}

/** Ett kort. Rubriken, siffran och raderna under är en länk; extras är egna länkar under den. */
function card({ title, href, onclick, value, lines = [], extras = [] }) {
  return h('article', { class: 'zb-card zb-dash__card' },
    h('a', { class: 'zb-dash__cardlink', href, onclick },
      h('span', { class: 'zb-label zb-dash__cardtitle' }, title),
      h('span', { class: 'zb-dash__value' }, value),
      lines.map((line) => h('span', { class: 'zb-small zb-dash__sub' }, line))),
    extras);
}

const extraLink = (href, text) => h('a', { class: 'zb-small zb-dash__extra', href }, text);

function section(title, content, className = '') {
  const id = `zb-dash-${title.toLowerCase().replace(/[^a-zåäö]+/g, '-')}`;
  return h('section', { class: `zb-dash__section ${className}`.trim(), 'aria-labelledby': id },
    h('h2', { class: 'zb-h3', id }, title),
    content);
}

/** Diagrammen ligger på kortytan, som deras färger är prövade mot (BRAND.md, Diagramfärger). */
const chartCard = (holder) => h('div', { class: 'zb-card zb-dash__chartcard' }, holder);

const empty = (message) => h('p', { class: 'zb-body zb-dash__empty' }, message);

function toInvoiceTable(rows) {
  if (rows.length === 0) return empty('Ingen ofakturerad tid.');
  return h('div', { class: 'zb-dash__tablewrap' },
    h('table', { class: 'zb-dash__table zb-dash__billing' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Månad'),
        h('th', { scope: 'col' }, 'Kund'),
        h('th', { scope: 'col', class: 'zb-num' }, 'Timmar'),
        h('th', { scope: 'col', class: 'zb-num' }, 'Belopp exkl. moms'),
        h('th', { scope: 'col' }, h('span', { class: 'zb-visually-hidden' }, 'Länkar')))),
      h('tbody', {}, rows.map((r) => {
        const what = `${r.customerName}, ${monthText(r.month)}`;
        return h('tr', {},
          h('td', { 'data-label': 'Månad' }, monthText(r.month)),
          h('td', { 'data-label': 'Kund' }, r.customerName),
          h('td', { class: 'zb-num', 'data-label': 'Timmar' }, formatHours(r.minutes)),
          h('td', { class: 'zb-num', 'data-label': 'Belopp exkl. moms' }, formatKronor(r.amountOre)),
          h('td', { class: 'zb-dash__actions' },
            h('a', { href: tidHref(r.month, r.customerId, 'ofakturerad'), 'aria-label': `Visa tid för ${what} (ofakturerad)` }, 'Visa tid'),
            ' ',
            h('a', { href: `#/fakturor/ny?kund=${r.customerId}&m=${r.month}`, class: 'zb-dash__invoice', 'aria-label': `Fakturera ${what}` }, 'Fakturera')));
      }))));
}

/**
 * Varje siffra länkar till sina poster: timmarna till Tid för månaden och kunden, det ofakturerade till Att fakturera
 * (kundens rader där summerar till cellen) och det obetalda till kundens obetalda fakturor. En nolla utan poster
 * länkas inte.
 */
function customerTable(rows, month, toBilling) {
  return h('div', { class: 'zb-dash__tablewrap' },
    h('table', { class: 'zb-dash__table' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Kund'),
        h('th', { scope: 'col', class: 'zb-num' }, 'Denna månad'),
        h('th', { scope: 'col', class: 'zb-num' }, 'Ofakturerat'),
        h('th', { scope: 'col', class: 'zb-num' }, 'Obetalt'))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('th', { scope: 'row' }, h('a', { href: tidHref(month, r.customerId) }, r.customerName)),
        h('td', { class: 'zb-num', 'data-label': 'Denna månad' },
          h('a', { href: tidHref(month, r.customerId), 'aria-label': `${formatHours(r.monthMinutes)} denna månad för ${r.customerName}` },
            formatHours(r.monthMinutes))),
        h('td', { class: 'zb-num', 'data-label': 'Ofakturerat' },
          r.unbilledOre === 0 ? formatKronor(0) : h('a', {
            href: '#att-fakturera', onclick: toBilling, 'aria-label': `${formatKronor(r.unbilledOre)} ofakturerat för ${r.customerName}`,
          }, formatKronor(r.unbilledOre))),
        h('td', { class: 'zb-num', 'data-label': 'Obetalt' },
          r.unpaidOre === 0 ? formatKronor(0) : h('a', {
            href: `#/fakturor?status=unpaid&kund=${r.customerId}`, 'aria-label': `${formatKronor(r.unpaidOre)} obetalt för ${r.customerName}`,
          }, formatKronor(r.unpaidOre))))))));
}
