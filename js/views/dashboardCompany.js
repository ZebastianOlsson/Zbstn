// Översikt: avsnittet Pengar i bolaget. Saldot och skatterna läses från flikarna Saldo och Skatt i Drive (companyData.js)
// och räknas i core/companyMoney.js. Avsnittet ritas bara när Kostnader gick att läsa, med samma rader.
import { h } from '../ui.js';
import { formatKronor } from '../core/format.js';
import { companyMoney } from '../core/companyMoney.js';
import { loadMoneyTabs, BALANCE_TAB, TAX_TAB } from '../companyData.js';
import { driveState } from './driveState.js';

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
  + (x.paidOre === 0 ? '' : `, minus betald preliminärskatt ${formatKronor(x.paidOre)}`);

function problemList(result) {
  const items = [
    ...result.balance.problems.map((p) => ({ tab: BALANCE_TAB, ...p })),
    ...result.tax.problems.map((p) => ({ tab: TAX_TAB, ...p })),
  ];
  if (items.length === 0) return null;
  return h('ul', { class: 'zb-small zb-dash__moneyproblems' },
    items.map((p) => h('li', {}, `Rad ${p.row} i fliken ${p.tab}: ${p.message}`)));
}

function drawMoney({ invoices, expenseRows, today }, result) {
  const money = companyMoney({
    invoices, expenseRows, today, balances: result.balance.rows, taxPayments: result.tax.rows,
  });
  const parts = [];
  if (money.balance !== null) parts.push(row(`Saldo på företagskontot ${money.balance.date}`, money.balance.ore));
  for (const v of money.vat) {
    parts.push(h('li', { class: 'zb-dash__moneyrow' },
      h('a', { class: 'zb-dash__moneylabel', href: `#/moms?ar=${v.year}` }, `Moms ${v.year} att betala`),
      h('span', { class: 'zb-dash__moneyamount' }, formatKronor(-v.remainingOre))));
  }
  for (const x of money.tax) parts.push(row(`Bolagsskatt ${x.year}, uppskattad`, -x.remainingOre, taxSub(x)));
  return [
    money.freeOre === null ? null : h('p', { class: 'zb-dash__moneytotal' },
      h('span', { class: 'zb-body zb-dash__moneytotallabel' }, 'Fritt att använda'),
      h('span', { class: `zb-dash__value${money.freeOre < 0 ? ' zb-dash__value--negative' : ''}` }, formatKronor(money.freeOre))),
    money.balance === null ? h('p', { class: 'zb-body' }, NO_BALANCE) : null,
    money.stale ? h('p', { class: 'zb-body' }, `Saldot är från ${money.balance.date}. Skriv in ett nytt i fliken Saldo.`) : null,
    parts.length > 0 ? h('ul', { class: 'zb-dash__moneyrows' }, parts) : null,
    problemList(result),
    h('p', { class: 'zb-small zb-dash__sub' }, NOTE),
  ];
}

/**
 * Läser Saldo och Skatt och ritar avsnittet i holder. Sätter holder.dataset.money till 'loading', 'ok' eller lägets
 * status. invoices och expenseRows är de som Översikt redan har, så att kvittomappen inte listas igen.
 * ctx = { invoices, expenseRows, today, api, google }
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
