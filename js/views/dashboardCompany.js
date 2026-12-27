// Översikt: avsnittet Pengar i bolaget. Saldot och skatterna läses från flikarna Saldo och Skatt i Drive (companyData.js)
// och räknas i core/companyMoney.js. Avsnittet ritas bara när Kostnader gick att läsa, med samma rader.
// Prognos och mål läser fliken Mål och räknar i core/forecast.js. Kommande datum läses från fliken Bolagskalender (core/companyCalendar.js) och beror inte på kostnaderna.
import { h } from '../ui.js';
import { fiscalYearOf } from '../core/fiscalYear.js';
import { formatKronor, formatHours } from '../core/format.js';
import { companyMoney } from '../core/companyMoney.js';
import { upcoming, daysText } from '../core/companyCalendar.js';
import { SOON_DAYS } from '../core/todo.js';
import { yearForecast, occupancy, goalForYear } from '../core/forecast.js';
import { loadMoneyTabs, loadCalendar, loadGoals, BALANCE_TAB, TAX_TAB, CALENDAR_TAB, GOALS_TAB } from '../companyData.js';
import { driveState } from './driveState.js';
import { problemList } from './problemList.js';

const TITLE_ID = 'zb-dash-pengar-i-bolaget';
const NOTE = 'Uppskattning. Lön, arbetsgivaravgifter och annat som inte finns i appen räknas inte. Stäm av med Eva.';
const NO_BALANCE = 'Skriv in saldot på företagskontot i fliken Saldo (rubrikerna Datum och Saldo).';
const MISSING_TAB = {
  [BALANCE_TAB]: 'Skapa fliken Saldo i kalkylarket med rubrikerna Datum och Saldo.',
  [TAX_TAB]: 'Skapa fliken Skatt i kalkylarket med rubrikerna Datum, Belopp, Avser och År.',
};

const row = (label, ore, sub = null) => h('li', { class: 'zb-dash__moneyrow' },
  h('span', { class: 'zb-dash__moneylabel' }, label),
  h('span', { class: 'zb-dash__moneyamount' }, formatKronor(ore)),
  sub === null ? null : h('span', { class: 'zb-small zb-dash__sub zb-dash__moneysub' }, sub));

const taxSub = (x) => `20,6 % av resultatet ${formatKronor(x.resultOre)}`
  + (x.paidOre === 0 ? '' : `, minus betald skatt ${formatKronor(x.paidOre)}`);

const moneyProblems = (result) => problemList([
  ...result.balance.problems.map((p) => ({ tab: BALANCE_TAB, ...p })),
  ...result.tax.problems.map((p) => ({ tab: TAX_TAB, ...p })),
]);

function drawMoney({ invoices, expenseRows, today, fiscalSetting }, result) {
  const money = companyMoney({
    invoices, expenseRows, today, fiscalSetting, balances: result.balance.rows, taxPayments: result.tax.rows,
  });
  const parts = [];
  if (money.balance !== null) parts.push(row(`Saldo på företagskontot ${money.balance.date}`, money.balance.ore));
  for (const v of money.vat) {
    parts.push(h('li', { class: 'zb-dash__moneyrow' },
      h('a', { class: 'zb-dash__moneylabel', href: `#/moms?ar=${v.year}` }, `Moms ${v.label} att betala`),
      h('span', { class: 'zb-dash__moneyamount' }, formatKronor(-v.remainingOre))));
  }
  for (const x of money.tax) parts.push(row(`Bolagsskatt ${x.label}, uppskattad`, -x.remainingOre, taxSub(x)));
  return [
    money.freeOre === null ? null : h('p', { class: 'zb-dash__moneytotal' },
      h('span', { class: 'zb-body zb-dash__moneytotallabel' }, 'Fritt att använda'),
      h('span', { class: `zb-dash__value${money.freeOre < 0 ? ' zb-dash__value--negative' : ''}` }, formatKronor(money.freeOre))),
    money.balance === null ? h('p', { class: 'zb-body' }, NO_BALANCE) : null,
    money.stale ? h('p', { class: 'zb-body' }, `Saldot är från ${money.balance.date}. Skriv in ett nytt i fliken Saldo.`) : null,
    money.paymentsAfterBalance
      ? h('p', { class: 'zb-body' }, `Skattebetalningar efter ${money.balance.date} räknas när du skriver in ett nytt saldo.`) : null,
    parts.length > 0 ? h('ul', { class: 'zb-dash__moneyrows' }, parts) : null,
    moneyProblems(result),
    h('p', { class: 'zb-small zb-dash__sub' }, NOTE),
  ];
}

/**
 * Läser Saldo och Skatt och ritar avsnittet i holder. Sätter holder.dataset.money till 'loading', 'ok' eller lägets
 * status. invoices och expenseRows är de som Översikt redan har, så att kvittomappen inte listas igen.
 * ctx = { invoices, expenseRows, today, fiscalSetting, api, google }
 */
export async function moneySection(holder, ctx) {
  const { api, google, today } = ctx;
  holder.hidden = false;
  holder.dataset.money = 'loading';
  holder.replaceChildren(h('h2', { class: 'zb-h3', id: TITLE_ID }, 'Pengar i bolaget'),
    h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, 'Läser saldo och skatt från Drive…'));
  let result;
  try {
    result = await loadMoneyTabs(api, google, today);
  } catch (err) {
    console.error('Saldo och skatt gick inte att läsa', err);
    result = { status: 'failed' };
  }
  if (!holder.isConnected) return;
  let body;
  if (result.status === 'ok') {
    try {
      body = drawMoney(ctx, result);
    } catch (err) {
      console.error('Pengar i bolaget gick inte att visa', err);
      result = { status: 'failed' };
    }
  }
  if (result.status === 'missing_tab') {
    body = [h('p', { class: 'zb-body' }, MISSING_TAB[result.tab])];
  } else if (result.status !== 'ok') {
    body = [driveState(result, {
      google, reload: () => moneySection(holder, ctx), connectText: 'Anslut Drive för att se pengarna i bolaget.', tab: result.tab,
    })];
  }
  holder.replaceChildren(h('h2', { class: 'zb-h3', id: TITLE_ID }, 'Pengar i bolaget'),
    h('div', { class: 'zb-card zb-dash__moneycard' }, body));
  holder.dataset.money = result.status;
}

const CAL_TITLE_ID = 'zb-dash-kommande-datum';
const CAL_MISSING_TAB = 'Skapa fliken Bolagskalender i kalkylarket med rubrikerna Datum och Vad.';
const calendarGeneration = new WeakMap(); // en äldre läsning får inte skriva över en nyare i samma hållare

const calendarRow = (r) => h('li', { class: 'zb-dash__calrow' },
  h('span', { class: `zb-dash__date${r.daysLeft < 0 ? ' zb-dash__date--overdue' : r.daysLeft <= SOON_DAYS ? ' zb-dash__date--soon' : ''}` },
    r.date, ' ', daysText(r.daysLeft)),
  h('span', { class: 'zb-dash__calwhat' }, r.what),
  r.link === null ? null : h('a', { class: 'zb-dash__callink', href: r.link, target: '_blank', rel: 'noopener' }, 'Öppna'),
  r.note === '' ? null : h('span', { class: 'zb-small zb-dash__sub zb-dash__calnote' }, r.note));

function drawCalendar(result, today) {
  const { overdue, soon, laterCount } = upcoming(result.rows, today);
  const rows = [...overdue, ...soon];
  return [
    rows.length === 0 ? h('p', { class: 'zb-body' }, 'Inga datum de närmaste 60 dagarna.')
      : h('ul', { class: 'zb-dash__calrows' }, rows.map(calendarRow)),
    laterCount > 0 ? h('p', { class: 'zb-small zb-dash__sub' }, `${laterCount} datum senare.`) : null,
    problemList(result.problems.map((p) => ({ tab: CALENDAR_TAB, ...p }))),
  ];
}

/**
 * Läser Bolagskalender och ritar Kommande datum i holder. Sätter holder.dataset.calendar till 'loading', 'ok' eller
 * lägets status. Hållaren är dold tills det finns något att visa: inte inställt och inte anslutet ger ingen ruta
 * (kostnadsrutan säger redan vad som saknas). ctx = { today, api, google, onResult? }, där onResult får läget (till Att göra)
 */
export async function calendarSection(holder, ctx) {
  const { api, google, today } = ctx;
  const mine = (calendarGeneration.get(holder) ?? 0) + 1;
  calendarGeneration.set(holder, mine);
  holder.dataset.calendar = 'loading';
  let result;
  try {
    result = await loadCalendar(api, google);
  } catch (err) {
    console.error('Bolagskalendern gick inte att läsa', err);
    result = { status: 'failed' };
  }
  if (mine !== calendarGeneration.get(holder) || !holder.isConnected) return;
  ctx.onResult?.(result);
  if (result.status === 'not_configured' || result.status === 'not_connected') {
    holder.hidden = true;
    holder.replaceChildren();
    holder.dataset.calendar = result.status;
    return;
  }
  let body;
  if (result.status === 'ok') {
    try {
      body = drawCalendar(result, today);
    } catch (err) {
      console.error('Kommande datum gick inte att visa', err);
      result = { status: 'failed' };
    }
  }
  if (result.status === 'missing_tab') {
    body = [h('p', { class: 'zb-body' }, CAL_MISSING_TAB)];
  } else if (result.status !== 'ok') {
    body = [driveState(result, {
      google, reload: () => calendarSection(holder, ctx), connectText: 'Anslut Drive för att se kommande datum.', tab: result.tab ?? CALENDAR_TAB,
    })];
  }
  holder.hidden = false;
  holder.replaceChildren(h('h2', { class: 'zb-h3', id: CAL_TITLE_ID }, 'Kommande datum'),
    h('div', { class: 'zb-card zb-dash__moneycard' }, body));
  holder.dataset.calendar = result.status;
}

const FC_TITLE_ID = 'zb-dash-prognos-och-mal';
const FC_NOTE = 'Prognos som räknar arbetad tid × pris på dagen arbetet gjordes. Stäm av med Eva om preliminärskatten behöver ändras.';
const GOALS_MISSING_TAB = 'Skapa fliken Mål i kalkylarket med rubrikerna År, Intäktsmål och Timmar per vecka för att sätta mål.';
const forecastGeneration = new WeakMap(); // en äldre läsning får inte skriva över en nyare i samma hållare

const amountRow = (label, value, sub = null, negative = false) => h('li', { class: 'zb-dash__moneyrow' },
  h('span', { class: 'zb-dash__moneylabel' }, label),
  h('span', { class: `zb-dash__moneyamount${negative ? ' zb-dash__value--negative' : ''}` }, value),
  sub === null ? null : h('span', { class: 'zb-small zb-dash__sub zb-dash__moneysub' }, sub));

function restSub(rest, inYear) {
  if (rest.reason === 'no_rate') return `Ingen tid med pris ${inYear}, så resten av året räknas inte.`;
  if (rest.reason === 'no_hours') return 'Ingen tid de senaste 4 veckorna och inget mål för timmar per vecka, så resten av året räknas inte.';
  return `${rest.days} arbetsdagar × ${formatHours(rest.minutesPerDay)}`
    + (rest.hoursFrom === 'recent' ? ' (snitt de senaste 4 veckorna)' : '')
    + ` × ${formatKronor(rest.rateOre)} per timme`;
}

function drawForecast(ctx, goal) {
  const { entries, invoices, expenseRows, today } = ctx;
  const fiscalYear = fiscalYearOf(ctx.fiscalSetting, today);
  const inYear = fiscalYear.calendar ? 'i år' : 'räkenskapsåret';
  const f = yearForecast({ entries, invoices, expenseRows, goal, today, fiscalYear });
  const o = occupancy({ entries, today, goal, fiscalYear });
  const diffText = f.prelimDiffOre === 0 ? 'Prognosen är lika stor.'
    : `Prognosen är ${formatKronor(Math.abs(f.prelimDiffOre))} ${f.prelimDiffOre > 0 ? 'högre' : 'lägre'} än så.`;
  const taxSubText = '20,6 % av resultatet.' + (f.prelimYearOre === null ? ''
    : ` Debiterad preliminärskatt för ${f.prelimMonths === 12 ? 'året' : `${f.prelimMonths} månader`} ${formatKronor(f.prelimYearOre)}. ${diffText}`);
  const occupancyRow = o.start === null
    ? h('li', { class: 'zb-dash__moneyrow' }, h('span', { class: 'zb-dash__moneylabel' }, fiscalYear.calendar ? 'Ingen tid i år ännu.' : 'Ingen tid det här räkenskapsåret ännu.'))
    : amountRow(`Beläggning ${inYear}`, o.percent === null ? '' : `${o.percent} %`,
      `${formatHours(o.workedMinutes)} av ${formatHours(o.possibleMinutes)} möjliga sedan ${o.start}, 8 h per arbetsdag`);
  return [
    h('p', { class: 'zb-dash__moneytotal' },
      h('span', { class: 'zb-body zb-dash__moneytotallabel' }, `Intäkter ${inYear}, prognos`),
      h('span', { class: 'zb-dash__value' }, formatKronor(f.revenueOre))),
    f.goalRevenueOre === null ? null : h('p', { class: 'zb-body' }, `Mål ${formatKronor(f.goalRevenueOre)}, ${f.goalPercent} %`),
    h('ul', { class: 'zb-dash__moneyrows' }, [
      amountRow('Arbetat hittills', formatKronor(f.workedOre),
        f.notInvoicedOre > 0 ? `varav inte fakturerat ${formatKronor(f.notInvoicedOre)}` : null),
      amountRow('Resten av året', formatKronor(f.rest.ore), restSub(f.rest, inYear)),
      amountRow(`Kostnader ${inYear}`, formatKronor(-f.costOre)),
      amountRow('Resultat, prognos', formatKronor(f.resultOre), null, f.resultOre < 0),
      amountRow('Bolagsskatt, prognos', formatKronor(f.taxOre), taxSubText),
      occupancyRow,
      amountRow('Snitt de senaste 4 veckorna',
        `${formatHours(o.recentWeekMinutes)} per vecka${o.goalWeekMinutes ? `, mål ${formatHours(o.goalWeekMinutes)}` : ''}`),
    ]),
  ];
}

/**
 * Läser fliken Mål och ritar Prognos och mål i holder. Sätter holder.dataset.forecast till 'loading' eller 'ok' och
 * holder.dataset.goals till målläget (ok, missing_tab, missing_headers, error, not_connected, ... eller failed).
 * Prognosen ritas i alla lägen; bara läget ok ger ett mål. ctx = { entries, invoices, expenseRows, today, fiscalSetting, api, google }
 */
export async function forecastSection(holder, ctx) {
  const { api, google, today } = ctx;
  const fiscalYear = fiscalYearOf(ctx.fiscalSetting, today);
  const year = fiscalYear.endYear; // raden i fliken Mål
  const mine = (forecastGeneration.get(holder) ?? 0) + 1;
  forecastGeneration.set(holder, mine);
  const title = () => h('h2', { class: 'zb-h3', id: FC_TITLE_ID }, `Prognos och mål ${fiscalYear.label}`);
  holder.hidden = false;
  holder.dataset.forecast = 'loading';
  delete holder.dataset.goals;
  holder.replaceChildren(title(), h('p', { class: 'zb-body zb-dash__loading', role: 'status' }, 'Läser mål från Drive…'));
  let result;
  try {
    result = await loadGoals(api, google);
  } catch (err) {
    console.error('Målen gick inte att läsa', err);
    result = { status: 'failed' };
  }
  if (mine !== forecastGeneration.get(holder) || !holder.isConnected) return;
  const goal = result.status === 'ok' ? goalForYear(result.rows, year) : null;
  let body;
  try {
    body = drawForecast(ctx, goal);
  } catch (err) {
    console.error('Prognosen gick inte att visa', err);
    holder.hidden = true;
    holder.replaceChildren();
    holder.dataset.forecast = 'failed';
    return;
  }
  if (result.status === 'missing_tab') {
    body.push(h('p', { class: 'zb-body' }, GOALS_MISSING_TAB));
  } else if (result.status === 'ok') {
    if (goal === null) body.push(h('p', { class: 'zb-body' }, `Lägg till en rad för ${year} i fliken Mål för att sätta mål.`));
    if (result.problems.length > 0) {
      body.push(problemList(result.problems.map((p) => ({ tab: GOALS_TAB, ...p }))));
    }
  } else {
    body.push(driveState(result, {
      google, reload: () => forecastSection(holder, ctx), connectText: 'Anslut Drive för att se dina mål.', tab: GOALS_TAB, alert: false,
    }));
  }
  body.push(h('p', { class: 'zb-small zb-dash__sub' }, FC_NOTE));
  holder.replaceChildren(title(), h('div', { class: 'zb-card zb-dash__moneycard' }, body));
  holder.dataset.goals = result.status;
  holder.dataset.forecast = 'ok';
}
