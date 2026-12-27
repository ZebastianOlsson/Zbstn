import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';
import { FAKE_GOOGLE_TOKEN } from './google.js';
import { formatKronor, formatHours } from '../../js/core/format.js';
import { parseExpenseSheet, checkExpenses } from '../../js/core/expenses.js';
import { companyMoney, parseBalanceSheet, parseTaxSheet } from '../../js/core/companyMoney.js';
import { parseGoalsSheet, goalForYear, yearForecast, occupancy } from '../../js/core/forecast.js';
import { toDashEntry } from '../../js/dashboardData.js';

// Torsdag i vecka 49. Förra veckan är 2026-11-23–29.
const NOW = '2026-12-03T10:00:00Z';
const NOW_S = Math.floor(Date.parse(NOW) / 1000);

const CUSTOMERS = [
  { id: 1, name: 'Kund AB', hourly_rate_ore: 100000, payment_terms_days: 30, is_active: true },
  { id: 2, name: 'Exempelbolaget AB', hourly_rate_ore: 120000, payment_terms_days: 30, is_active: true },
];
const PROJECTS = [
  { id: 10, customer_id: 1, name: 'Löpande', hourly_rate_ore: null, is_active: true },
  { id: 11, customer_id: 1, name: 'Förstudie', hourly_rate_ore: 150000, is_active: true },
  { id: 20, customer_id: 2, name: 'Löpande', hourly_rate_ore: null, is_active: true },
];
const entry = (id, date, minutes, project_id, invoice_id = null) => ({ id, date, minutes, notes: '- Påhittad text', project_id, invoice_id });

const ENTRIES = [
  entry(1, '2026-12-01', 450, 10), // ofakturerad, denna vecka och månad
  entry(2, '2026-12-02', 300, 20), // ofakturerad, Exempelbolaget AB
  entry(3, '2026-11-24', 480, 10, 100), // fakturerad (förfallen faktura), förra veckan
  entry(4, '2026-11-25', 120, 11), // ofakturerad, eget pris 1 500 kr
  entry(5, '2026-11-26', 240, 20, 103), // i utkast
  entry(6, '2026-10-15', 360, 10, 101), // fakturerad (betald)
  entry(7, '2026-11-30', 60, 10), // ofakturerad, måndag i vecka 49 men i november
];
const invoice = (id, customer_id, status, total_ore, fields = {}) => ({
  id, customer_id, customer_name: CUSTOMERS.find((c) => c.id === customer_id).name, status, total_ore, amount_ex_vat_ore: (total_ore / 5) * 4, vat_ore: total_ore / 5,
  number: status === 'draft' ? null : id,
  period_from: '2026-10-01', period_to: '2026-10-31', invoice_date: null, due_date: null, paid_date: null, refunded_date: null, is_credit_note: false, is_credited: false, original_paid: false, ...fields,
});
const INVOICES = [
  invoice(100, 1, 'issued', 600000, { invoice_date: '2026-10-31', due_date: '2026-11-30' }), // förfallen
  invoice(101, 1, 'paid', 450000, { invoice_date: '2026-10-20', due_date: '2026-11-19', paid_date: '2026-11-10' }),
  invoice(102, 2, 'issued', 200000, { invoice_date: '2026-11-20', due_date: '2026-12-20' }),
  invoice(103, 2, 'draft', 600000),
];

/** Låtsad databas med de filter som Översikt och Ny faktura använder: eq, gte, lte, in och is.null. */
function fakeDb({ entries = ENTRIES, invoices = INVOICES, fail = null } = {}) {
  const project = (id) => PROJECTS.find((p) => p.id === id);
  const customer = (id) => CUSTOMERS.find((c) => c.id === id);
  const invoiceOf = (id) => invoices.find((i) => i.id === id);
  const entryApi = (e) => {
    const p = project(e.project_id);
    const c = customer(p.customer_id);
    const inv = invoiceOf(e.invoice_id);
    return {
      ...e,
      projects: { name: p.name, customer_id: p.customer_id, hourly_rate_ore: p.hourly_rate_ore, customers: { name: c.name, hourly_rate_ore: c.hourly_rate_ore } },
      invoices: inv ? { number: inv.number, status: inv.status } : null,
    };
  };
  function where(rows, path) {
    for (const [key, value] of new URLSearchParams(path.split('?')[1] ?? '')) {
      if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
      const dot = value.indexOf('.');
      const [op, arg] = [value.slice(0, dot), value.slice(dot + 1)];
      rows = rows.filter((r) => {
        const v = r[key] == null ? null : String(r[key]);
        if (op === 'eq') return v === arg;
        if (op === 'gte') return v >= arg;
        if (op === 'lte') return v <= arg;
        if (op === 'in') return arg.slice(1, -1).split(',').includes(v);
        if (op === 'is') return arg === 'null' ? v === null : true;
        throw new Error(`okänt filter ${key}=${value}`);
      });
    }
    return rows;
  }
  const page = (rows, path) => (/offset=([1-9])/.test(path) ? [] : rows);
  const db = { fail };
  const routes = [
    { path: /^\/rest\/v1\/customers\?/, reply: (req) => ({ json: where(CUSTOMERS, req.path) }) },
    { path: /^\/rest\/v1\/projects\?/, reply: (req) => ({ json: where(PROJECTS, req.path) }) },
    {
      path: /^\/rest\/v1\/time_entries\?/,
      reply: (req) => {
        if (db.fail) throw new Error('nätfel');
        const rows = where(entries, req.path).sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
        return { json: page(rows, req.path).map(entryApi) };
      },
    },
    { path: /^\/rest\/v1\/invoice_list\?/, reply: (req) => ({ json: page(where(invoices, req.path), req.path) }) },
  ];
  return { db, routes };
}

// Påhittat kalkylark och kvittomapp. Kostnader 2026 exkl. moms: 1 000 kr (november), 500 kr (december) och
// 100 kr (mars), alltså 1 600 kr. Felbutiken har fel momssats och räknas inte; förra årets rad räknas inte i år.
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const FOLDER_ID = 'FoL_456-uvwFoL_456-uvw';
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
const COSTS = [
  ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Kategori', 'Kvitto'],
  [serial('2026-11-10'), 'Leverantör AB', 1250, 25, 'Programvara', ''],
  [serial('2026-12-02'), 'Exempelbutiken', 500, 0, 'Övrigt', ''],
  [serial('2026-03-05'), 'Leverantör AB', 125, 25, 'Programvara', ''],
  [serial('2026-12-01'), 'Felbutiken', 300, 'abc', 'Övrigt', ''],
  [serial('2025-12-01'), 'Leverantör AB', 1000, 25, '', ''],
];

/**
 * drive: 'connected' (inställd och ansluten), 'disconnected' (inställd, inte ansluten) eller 'unset' (inga länkar
 * i Inställningar, som i de äldre testerna). sheets: svaret på arket, standard COSTS. googleDrive: svaret på
 * kvittomappens filista, standard en tom mapp. charts: om diagrammen är utfällda. fiscal: [start, slut] för det första
 * räkenskapsåret (standard kalenderår). now: klockan.
 */
async function open(t, { hash = '#/', drive = 'unset', sheets, googleDrive, googleClientId, charts = 'open', fiscal = null, now = NOW, extraRoutes = [], ...options } = {}) {
  const fake = fakeDb(options);
  const settings = drive === 'unset' ? {} : { google_sheet_id: SHEET_ID, receipts_folder_id: FOLDER_ID };
  const app = await openApp({
    hash, now, googleClientId, storage: { 'zb.charts': charts },
    google: { sheets: sheets ?? (() => ({ json: { values: COSTS } })), drive: googleDrive },
    routes: [...extraRoutes, ...fake.routes, {
      path: /^\/rest\/v1\/company_settings\?select=google_sheet_id,receipts_folder_id$/, reply: () => ({ json: [settings] }),
    }, {
      path: /^\/rest\/v1\/company_settings\?select=first_fiscal_year_start,first_fiscal_year_end$/,
      reply: () => ({ json: fiscal ? [{ first_fiscal_year_start: fiscal[0], first_fiscal_year_end: fiscal[1] }] : [] }),
    }],
  });
  t.after(app.close);
  if (drive === 'connected') {
    await app.page.evaluate(([token, expiresAt]) => sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt })),
      [FAKE_GOOGLE_TOKEN, Date.parse(now) + 3600_000]);
    await app.page.reload();
  }
  return { ...app, db: fake.db };
}

const ALSO_MISSING = 'Pengar i bolaget och Prognos och mål visas inte heller, eftersom de räknar med kostnaderna.';
const ready = (page) => page.locator('.zb-dash[data-state="ready"]').waitFor();
const text = (s) => s.replace(/\s+/g, ' ').trim();
const card = (page, title) => page.locator('.zb-dash__card', { has: page.locator('.zb-dash__cardtitle', { hasText: new RegExp(`^${title}$`) }) });
const cardText = async (page, title) => text(await card(page, title).innerText());

function cells(locator) {
  return locator.evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
}

test('översikt: kortens siffror från påhittad tid och fakturor', async (t) => {
  const app = await open(t);
  const { page } = app;
  await ready(page);
  assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Översikt');
  assert.deepEqual(await page.locator('.zb-dash__cardtitle').allInnerTexts(),
    ['Denna vecka', 'Denna månad', 'Ofakturerat', 'Obetalt', 'Betalt i år', 'Snitt per arbetsdag'].map((s) => s.toUpperCase()));

  assert.equal(await cardText(page, 'Denna vecka'), 'DENNA VECKA 13,5 h förra veckan: 14 h');
  assert.equal(await cardText(page, 'Denna månad'), 'DENNA MÅNAD 12,5 h förra månaden: 15 h');
  assert.equal(await cardText(page, 'Ofakturerat'), 'OFAKTURERAT 15,5 h 17 500,00 kr exkl. moms I utkast: 4 h');
  assert.equal(await cardText(page, 'Obetalt'), 'OBETALT 8 000,00 kr inkl. moms 1 förfallen');
  assert.equal(await cardText(page, 'Betalt i år'), 'BETALT I ÅR 4 500,00 kr inkl. moms');
  assert.equal(await cardText(page, 'Snitt per arbetsdag'), 'SNITT PER ARBETSDAG 6,25 h 2 dagar denna månad');

  assert.deepEqual(await page.locator('.zb-dash h2').allInnerTexts(),
    ['Att göra', 'Att fakturera', 'Per kund', 'Timmar per vecka', 'Timmar per månad i år', 'Intäkter och kostnader per månad i år']);
  assert.deepEqual(await cells(page.locator('#att-fakturera tbody tr')), [
    ['november 2026', 'Kund AB', '3 h', '4 000,00 kr', 'Visa tid Fakturera'],
    ['december 2026', 'Exempelbolaget AB', '5 h', '6 000,00 kr', 'Visa tid Fakturera'],
    ['december 2026', 'Kund AB', '7,5 h', '7 500,00 kr', 'Visa tid Fakturera'],
  ]);
  assert.deepEqual(await cells(page.locator('.zb-dash__customers thead tr')), [['Kund', 'Denna månad', 'Ofakturerat', 'Obetalt']]);
  assert.deepEqual(await cells(page.locator('.zb-dash__customers tbody tr')), [
    ['Exempelbolaget AB', '5 h', '6 000,00 kr', '2 000,00 kr'],
    ['Kund AB', '7,5 h', '11 500,00 kr', '6 000,00 kr'],
  ]);
  assert.deepEqual(app.errors, []);
});

test('översikt: varje kort och tabellrad länkar rätt', async (t) => {
  const app = await open(t);
  const { page } = app;
  await ready(page);
  const href = (locator) => locator.getAttribute('href');
  const main = (title) => card(page, title).locator('.zb-dash__cardlink');
  assert.equal(await href(main('Denna vecka')), '#/tid?m=2026-12');
  assert.equal(await href(main('Denna månad')), '#/tid?m=2026-12');
  // Jämförelserna har egna länkar: vecka 48 (torsdag 2026-11-26) och november.
  assert.equal(await href(card(page, 'Denna vecka').getByRole('link', { name: 'förra veckan: 14 h' })), '#/tid?m=2026-11');
  assert.equal(await href(card(page, 'Denna månad').getByRole('link', { name: 'förra månaden: 15 h' })), '#/tid?m=2026-11');
  assert.equal(await href(main('Ofakturerat')), '#att-fakturera');
  assert.equal(await href(card(page, 'Ofakturerat').getByRole('link', { name: 'I utkast: 4 h' })), '#/fakturor?status=draft');
  assert.equal(await href(main('Obetalt')), '#/fakturor?status=unpaid');
  assert.equal(await href(main('Betalt i år')), '#/fakturor?betald=2026');
  assert.equal(await href(main('Snitt per arbetsdag')), '#/tid?m=2026-12');

  const rows = page.locator('#att-fakturera tbody tr');
  const links = await rows.evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('a')].map((a) => a.getAttribute('href'))));
  assert.deepEqual(links, [
    ['#/tid?m=2026-11&kund=1&status=ofakturerad', '#/fakturor/ny?kund=1&m=2026-11'],
    ['#/tid?m=2026-12&kund=2&status=ofakturerad', '#/fakturor/ny?kund=2&m=2026-12'],
    ['#/tid?m=2026-12&kund=1&status=ofakturerad', '#/fakturor/ny?kund=1&m=2026-12'],
  ]);
  assert.equal(await rows.first().getByRole('link', { name: /^Visa tid/ }).getAttribute('aria-label'), 'Visa tid för Kund AB, november 2026 (ofakturerad)');
  assert.equal(await rows.first().getByRole('link', { name: /^Fakturera/ }).getAttribute('aria-label'), 'Fakturera Kund AB, november 2026');
  const customerLinks = await page.locator('.zb-dash__customers tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('a')]
    .map((a) => [a.textContent.replace(/\s+/g, ' '), a.getAttribute('href')])));
  assert.deepEqual(customerLinks, [
    [['Exempelbolaget AB', '#/tid?m=2026-12&kund=2'], ['5 h', '#/tid?m=2026-12&kund=2'],
      ['6 000,00 kr', '#att-fakturera'], ['2 000,00 kr', '#/fakturor?status=unpaid&kund=2']],
    [['Kund AB', '#/tid?m=2026-12&kund=1'], ['7,5 h', '#/tid?m=2026-12&kund=1'],
      ['11 500,00 kr', '#att-fakturera'], ['6 000,00 kr', '#/fakturor?status=unpaid&kund=1']],
  ]);

  // Ankaret till Att fakturera stannar på Översikt och flyttar fokus till tabellen.
  await main('Ofakturerat').click();
  await page.waitForFunction(() => document.activeElement?.id === 'att-fakturera');
  assert.equal(await page.evaluate(() => location.hash), '#/');
  assert.equal(await page.locator('.zb-dash[data-state="ready"]').count(), 1);

  // Betalt i år öppnar exakt de rader som kortet räknar.
  await main('Betalt i år').click();
  await page.locator('.zb-invoices[data-state="ready"][data-paid="2026"]').waitFor();
  assert.equal(text(await page.locator('.zb-invoices__paidline').innerText()), 'Betalt och återbetalt 2026: 4 500,00 kr');
  assert.deepEqual(app.errors, []);
});

/** Öre ur en text som '6 000,00 kr'. */
const ore = (kronor) => Number(kronor.replace(/[^0-9-]/g, ''));

test('översikt: Obetalt per kund, förra månaden, förra veckan och Visa tid visar de poster som siffran räknats ur', async (t) => {
  const app = await open(t);
  const { page } = app;
  await ready(page);
  const customerRow = (name) => page.locator('.zb-dash__customers tbody tr', { has: page.getByRole('link', { name, exact: true }) });

  // Obetalt per kund: Fakturor visar exakt de obetalda fakturor vars summa är cellen.
  for (const [name, id] of [['Kund AB', 1], ['Exempelbolaget AB', 2]]) {
    await page.evaluate(() => { location.hash = '#/'; });
    await ready(page);
    const cell = customerRow(name).locator('td').nth(2);
    const amount = text(await cell.innerText());
    await cell.getByRole('link').click();
    await page.locator(`.zb-invoices[data-state="ready"][data-filter="unpaid|${id}"]`).waitFor();
    const rows = await cells(page.locator('.zb-invoices__table tbody tr'));
    assert.ok(rows.length > 0, name);
    assert.ok(rows.every((r) => r[1] === name), name);
    assert.equal(rows.reduce((sum, r) => sum + ore(r[5]), 0), ore(amount), name);
  }
  assert.deepEqual((await cells(page.locator('.zb-invoices__table tbody tr'))).map((r) => [r[0], r[5], r[6]]), [['102', '2 000,00 kr', 'Utfärdad']]);

  // Förra månaden: Tid för november visar samma summa.
  await page.evaluate(() => { location.hash = '#/'; });
  await ready(page);
  await card(page, 'Denna månad').getByRole('link', { name: 'förra månaden: 15 h' }).click();
  await page.locator('.zb-time__summary', { hasText: /^15 h · 4 dagar/ }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid?m=2026-11');
  // Förra veckan (vecka 48) syns på samma sida med samma summa.
  await page.evaluate(() => { location.hash = '#/'; });
  await ready(page);
  await card(page, 'Denna vecka').getByRole('link', { name: 'förra veckan: 14 h' }).click();
  const week48 = page.locator('.zb-time__week[aria-label="V. 48"] .zb-time__weeksum');
  await week48.waitFor();
  assert.equal(await week48.innerText(), '14 h');

  // Visa tid: Tid för kunden och månaden, bara ofakturerat, med radens timmar.
  await page.evaluate(() => { location.hash = '#/'; });
  await ready(page);
  await page.locator('#att-fakturera tbody tr').first().getByRole('link', { name: /^Visa tid/ }).click();
  await page.locator('.zb-time__summary', { hasText: /^3 h · 2 dagar/ }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid?m=2026-11&kund=1&status=ofakturerad');
  assert.deepEqual(app.errors, []);
});

test('översikt: 00:30 svensk tid den 1:a räknar vecka och månad på det svenska datumet', async (t) => {
  // Måndag 2026-06-01 00:30 i Stockholm är söndag 2026-05-31 22:30 UTC: en annan dag, vecka och månad.
  const fake = fakeDb({ entries: [entry(1, '2026-05-31', 120, 10), entry(2, '2026-06-01', 300, 10)], invoices: [] });
  const app = await openApp({ storage: { 'zb.charts': 'open' }, hash: '#/', now: '2026-05-31T22:30:00Z', routes: fake.routes });
  t.after(app.close);
  const { page } = app;
  await ready(page);
  assert.equal(await cardText(page, 'Denna vecka'), 'DENNA VECKA 5 h förra veckan: 2 h');
  assert.equal(await cardText(page, 'Denna månad'), 'DENNA MÅNAD 5 h förra månaden: 2 h');
  const main = (title) => card(page, title).locator('.zb-dash__cardlink');
  assert.equal(await main('Denna vecka').getAttribute('href'), '#/tid?m=2026-06');
  assert.equal(await main('Denna månad').getAttribute('href'), '#/tid?m=2026-06');
  assert.equal(await card(page, 'Denna månad').getByRole('link', { name: 'förra månaden: 2 h' }).getAttribute('href'), '#/tid?m=2026-05');
  assert.equal(await card(page, 'Denna vecka').getByRole('link', { name: 'förra veckan: 2 h' }).getAttribute('href'), '#/tid?m=2026-05');
  const weeks = await page.getByRole('figure', { name: 'Timmar per vecka' }).locator('a.zb-chart__bar').evaluateAll((as) => as.map((a) => a.getAttribute('aria-label')));
  assert.deepEqual(weeks.slice(-2), ['Vecka 22: 2 h', 'Vecka 23: 5 h']);
  const months = await page.getByRole('figure', { name: 'Timmar per månad i år' }).locator('a.zb-chart__bar').count();
  assert.equal(months, 6);
  assert.deepEqual(app.errors, []);
});

test('översikt: Fakturera öppnar Ny faktura med kund och månad förvalda', async (t) => {
  const app = await open(t);
  const { page } = app;
  await ready(page);
  const row = page.locator('#att-fakturera tbody tr').first();
  await row.getByRole('link', { name: /^Fakturera/ }).click();
  await page.locator('.zb-invoice-new__entries[data-state="ready"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor/ny?kund=1&m=2026-11');
  const form = page.getByRole('form', { name: 'Ny faktura' });
  assert.equal(await form.getByLabel('Kund').inputValue(), '1');
  assert.equal(await form.getByLabel('Från').inputValue(), '2026-11-01');
  assert.equal(await form.getByLabel('Till').inputValue(), '2026-11-30');
  // Samma tid som raden på Översikt: 3 h och 4 000,00 kr exkl. moms.
  assert.deepEqual(await page.locator('.zb-invoice-new__table tbody tr td:nth-child(2)').allTextContents(), ['2026-11-25', '2026-11-30']);
  const exVat = page.locator('.zb-invoice__totals tr', { hasText: 'Summa exkl. moms' }).locator('td');
  assert.equal(text(await exVat.innerText()), '4 000,00 kr');
  assert.deepEqual(app.errors, []);
});

test('översikt: staplarna är länkar med aria-label och tabellvy', async (t) => {
  const app = await open(t);
  const { page } = app;
  await ready(page);
  const weekly = page.getByRole('figure', { name: 'Timmar per vecka' });
  const bars = weekly.locator('a.zb-chart__bar');
  assert.equal(await bars.count(), 26);
  const labels = await bars.evaluateAll((as) => as.map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]));
  assert.deepEqual(labels[0], ['Vecka 24: 0 h', '#/tid?m=2026-06']);
  assert.deepEqual(labels.slice(-2), [['Vecka 48: 14 h', '#/tid?m=2026-11'], ['Vecka 49: 13,5 h', '#/tid?m=2026-12']]);
  assert.ok(labels.some(([label, link]) => label === 'Vecka 42: 6 h' && link === '#/tid?m=2026-10'));

  const monthly = page.getByRole('figure', { name: 'Timmar per månad i år' });
  const months = await monthly.locator('a.zb-chart__bar').evaluateAll((as) => as.map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]));
  assert.equal(months.length, 12);
  assert.deepEqual(months[0], ['Januari: 0 h. Fakturerad 0 h, Ej fakturerad (även utkast) 0 h', '#/tid?m=2026-01']);
  assert.deepEqual(months.slice(-2), [
    ['November: 15 h. Fakturerad 8 h, Ej fakturerad (även utkast) 7 h', '#/tid?m=2026-11'],
    ['December: 12,5 h. Fakturerad 0 h, Ej fakturerad (även utkast) 12,5 h', '#/tid?m=2026-12'],
  ]);
  // Två serier: teckenförklaring. En serie: ingen.
  assert.deepEqual(await monthly.locator('.zb-chart__legend li').allInnerTexts(), ['Fakturerad', 'Ej fakturerad (även utkast)']);
  assert.equal(await weekly.locator('.zb-chart__legend').count(), 0);
  // En y-axel med 3–5 runda skalsteg.
  const ticks = await weekly.locator('.zb-chart__ytick').allTextContents();
  assert.ok(ticks.length >= 3 && ticks.length <= 5, ticks.join('|'));
  assert.equal(ticks[0], '0 h');
  // Inte en siffra på varje stapel.
  assert.ok(await weekly.locator('.zb-chart__value').count() <= 2);

  // Tabellvyn är dold men finns för skärmläsare.
  const weekTable = weekly.locator('.zb-visually-hidden table');
  const hiddenBox = await weekly.locator('.zb-visually-hidden').boundingBox();
  assert.ok(hiddenBox.width <= 1 && hiddenBox.height <= 1, JSON.stringify(hiddenBox));
  const weekRows = await cells(weekTable.locator('tbody tr'));
  assert.equal(weekRows.length, 26);
  assert.deepEqual(weekRows.at(-1), ['Vecka 49', '13,5 h']);
  assert.deepEqual(await cells(monthly.locator('table thead tr')), [['Månad', 'Fakturerad', 'Ej fakturerad (även utkast)', 'Totalt']]);
  assert.deepEqual((await cells(monthly.locator('table tbody tr'))).at(-2), ['November', '8 h', '7 h', '15 h']);

  // Verktygstips vid hovring och fokus.
  const tooltip = weekly.locator('.zb-chart__tooltip');
  await bars.last().hover();
  await tooltip.filter({ hasText: 'Vecka 49' }).waitFor();
  assert.match(text(await tooltip.innerText()), /13,5 h/);
  await page.mouse.move(0, 0);
  await tooltip.waitFor({ state: 'hidden' });
  await monthly.locator('a.zb-chart__bar').nth(10).focus();
  const monthTip = monthly.locator('.zb-chart__tooltip');
  await monthTip.filter({ hasText: 'November' }).waitFor();
  assert.match(text(await monthTip.innerText()), /8 h Fakturerad/);
  assert.match(text(await monthTip.innerText()), /7 h Ej fakturerad \(även utkast\)/);

  await bars.nth(24).click();
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-11');
  assert.deepEqual(app.errors, []);
});

test('översikt: tom databas visar nollor och Ingen tid registrerad än.', async (t) => {
  const app = await open(t, { entries: [], invoices: [] });
  const { page } = app;
  await ready(page);
  assert.equal(await cardText(page, 'Denna vecka'), 'DENNA VECKA 0 h förra veckan: 0 h');
  assert.equal(await cardText(page, 'Ofakturerat'), 'OFAKTURERAT 0 h 0,00 kr exkl. moms');
  assert.equal(await cardText(page, 'Obetalt'), 'OBETALT 0,00 kr inkl. moms 0 förfallna');
  assert.equal(await cardText(page, 'Betalt i år'), 'BETALT I ÅR 0,00 kr inkl. moms');
  assert.equal(await cardText(page, 'Snitt per arbetsdag'), 'SNITT PER ARBETSDAG 0 h 0 dagar denna månad');
  assert.equal(await page.getByText('Ingen tid registrerad än.').count(), 3);
  assert.equal(await page.locator('a.zb-chart__bar').count(), 0);
  assert.equal(await page.getByText('Ingen ofakturerad tid.').count(), 1);
  assert.deepEqual(app.errors, []);
});

test('översikt: fel vid laddningen visas med Försök igen, som laddar om', async (t) => {
  const app = await open(t, {});
  const { page, db } = app;
  await ready(page);
  db.fail = true;
  await page.reload();
  const alert = page.getByRole('alert');
  await alert.filter({ hasText: 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.' }).waitFor();
  assert.equal(await page.locator('.zb-dash[data-state="error"]').count(), 1);
  db.fail = false;
  await alert.getByRole('button', { name: 'Försök igen' }).click();
  await ready(page);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.match(await cardText(page, 'Denna vecka'), /13,5 h/);
});

test('inloggning landar på Översikt och menyn börjar med Översikt', async (t) => {
  const fake = fakeDb();
  const app = await openApp({
    session: false, hash: '#/', now: NOW,
    routes: [...fake.routes, {
      method: 'POST', path: /^\/auth\/v1\/token\?grant_type=password$/,
      reply: () => ({ json: { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, expires_at: NOW_S + 3600, user: { id: 'user-1' } } }),
    }],
  });
  t.after(app.close);
  const { page } = app;
  await page.getByLabel('E-post').fill('kund@example.com');
  await page.getByLabel('Lösenord').fill('hemligt');
  await page.getByRole('button', { name: 'Logga in' }).click();
  await ready(page);
  assert.equal(await page.evaluate(() => location.hash), '#/');
  const nav = page.getByRole('navigation');
  assert.deepEqual(await nav.locator('.zb-nav__link').allTextContents(), ['Översikt', 'Tidslinje', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Moms', 'Underlag', 'Kunder', 'Inställningar']);
  assert.equal(await nav.getByRole('link', { name: 'Översikt' }).getAttribute('href'), '#/');
  assert.equal(await nav.getByRole('link', { name: 'Översikt' }).getAttribute('aria-current'), 'page');
  assert.equal(await nav.locator('.zb-nav__brand').getAttribute('href'), '#/');

  // Tid är inte markerad på Översikt, och Översikt inte på Tid.
  assert.equal(await nav.getByRole('link', { name: 'Tid', exact: true }).getAttribute('aria-current'), null);
  await nav.getByRole('link', { name: 'Tid', exact: true }).click();
  await nav.locator('a[aria-current="page"]', { hasText: 'Tid' }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Översikt' }).getAttribute('aria-current'), null);
  assert.deepEqual(app.errors, []);
});

// ---- Kostnader och resultat från Drive ----

const costsReady = (page, state = 'ok') => page.locator(`.zb-dash[data-state="ready"][data-costs="${state}"]`).waitFor();
const REVENUE_CHART = 'Intäkter och kostnader per månad i år';

test('översikt: Kostnader i år och Resultat i år stämmer med Kostnader- och Fakturor-sidornas summor', async (t) => {
  const app = await open(t, { drive: 'connected' });
  const { page } = app;
  await costsReady(page);
  assert.deepEqual((await page.locator('.zb-dash__cardtitle').allInnerTexts()).slice(-2), ['KOSTNADER I ÅR', 'RESULTAT I ÅR']);
  assert.equal(await cardText(page, 'Kostnader i år'), 'KOSTNADER I ÅR 1 600,00 kr exkl. moms 1 rad behöver rättas');
  assert.equal(await cardText(page, 'Resultat i år'), 'RESULTAT I ÅR 8 400,00 kr exkl. moms Intäkter 10 000,00 kr · Kostnader 1 600,00 kr');
  assert.equal(await card(page, 'Kostnader i år').locator('.zb-dash__cardlink').getAttribute('href'), '#/kostnader?ar=2026');
  const result = card(page, 'Resultat i år');
  // Resultatet är en skillnad och har ingen egen länk; dess två delar länkar till sina rader.
  assert.equal(await result.locator('.zb-dash__cardlink').count(), 0);
  const revenueLink = result.getByRole('link', { name: 'Intäkter 10 000,00 kr' });
  const costLink = result.getByRole('link', { name: 'Kostnader 1 600,00 kr' });
  assert.equal(await revenueLink.getAttribute('href'), '#/fakturor?fakturaar=2026');
  assert.equal(await costLink.getAttribute('href'), '#/kostnader?ar=2026');

  const x = ore(await revenueLink.innerText());
  const y = ore(await costLink.innerText());
  assert.equal(ore(await result.locator('.zb-dash__value').innerText()), x - y);

  await revenueLink.click();
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026"]').waitFor();
  assert.equal(ore((await page.locator('.zb-invoices__revenueline').innerText()).split(':')[1]), x);
  assert.match(text(await page.locator('.zb-invoices__revenueline').innerText()), /^Intäkt exkl\. moms 2026: 10 000,00 kr$/);

  await page.goBack();
  await costsReady(page);
  await card(page, 'Resultat i år').getByRole('link', { name: 'Kostnader 1 600,00 kr' }).click();
  await page.locator('.zb-exp__body[data-state="ok"]').waitFor();
  const exVat = page.locator('.zb-exp__sum', { hasText: 'Exkl. moms' }).locator('.zb-dash__value');
  assert.equal(ore(await exVat.innerText()), y);
  assert.equal(await page.evaluate(() => location.hash), '#/kostnader?ar=2026');
  assert.deepEqual(app.errors, []);
});

/**
 * Varje resultatetikett hålls vid sin egen grupp: den är centrerad över gruppen, eller (vid kanten) slutar eller
 * börjar där gruppen gör, och månaden i texten är gruppens.
 */
async function notesAtOwnGroup(chart) {
  const placed = await chart.locator('svg').evaluate((svg) => {
    const groups = [...svg.querySelectorAll('.zb-chart__group')].map((g) => {
      const boxes = [...g.querySelectorAll('.zb-chart__hit')].map((r) => r.getBBox());
      const slot = { from: boxes[0].x, to: boxes.at(-1).x + boxes.at(-1).width };
      const label = g.querySelector('a').getAttribute('aria-label').slice(0, 3).toLowerCase();
      return { ...slot, label };
    });
    return [...svg.querySelectorAll('.zb-chart__note')].map((n) => {
      const box = n.getBBox();
      const month = n.textContent.split(' ')[1];
      const own = groups.find((g) => g.label === month);
      return { month, anchor: n.getAttribute('text-anchor'), x: Number(n.getAttribute('x')), from: box.x, to: box.x + box.width, own };
    });
  });
  assert.ok(placed.length >= 1);
  for (const note of placed) {
    assert.ok(note.own, JSON.stringify(note));
    // Ankarpunkten ligger inom månadens egen del av diagrammet.
    assert.ok(note.x >= note.own.from - 0.5 && note.x <= note.own.to + 0.5, JSON.stringify(note));
    if (note.anchor === 'end') assert.ok(note.to <= note.own.to + 1, JSON.stringify(note));
  }
  // Den senaste etiketten slutar vid december, inte över november.
  assert.equal(placed.at(-1).month, 'dec');
}

test('översikt: diagram 3 har en grupp per månad, länkar per stapel och Resultat som etikett', async (t) => {
  const app = await open(t, { drive: 'connected' });
  const { page } = app;
  await costsReady(page);
  const chart = page.getByRole('figure', { name: REVENUE_CHART });
  const groups = chart.locator('.zb-chart__group');
  assert.equal(await groups.count(), 12);
  const bars = await groups.evaluateAll((gs) => gs.map((g) => [...g.querySelectorAll('a.zb-chart__bar')]
    .map((a) => [a.getAttribute('aria-label').replace(/\s/g, ' '), a.getAttribute('href')])));
  assert.ok(bars.every((g) => g.length === 2));
  assert.deepEqual(bars[0], [
    ['Januari, Intäkter: 0,00 kr', '#/fakturor?fakturamanad=2026-01'], ['Januari, Kostnader: 0,00 kr', '#/kostnader?m=2026-01'],
  ]);
  assert.deepEqual(bars[9], [
    ['Oktober, Intäkter: 8 400,00 kr', '#/fakturor?fakturamanad=2026-10'], ['Oktober, Kostnader: 0,00 kr', '#/kostnader?m=2026-10'],
  ]);
  assert.deepEqual(bars[10], [
    ['November, Intäkter: 1 600,00 kr', '#/fakturor?fakturamanad=2026-11'], ['November, Kostnader: 1 000,00 kr', '#/kostnader?m=2026-11'],
  ]);
  // Teckenförklaring, en y-axel i kronor och tabellvy med en kolumn per serie och Resultat.
  assert.deepEqual(await chart.locator('.zb-chart__legend li').allInnerTexts(), ['Intäkter', 'Kostnader']);
  const ticks = await chart.locator('.zb-chart__ytick').allTextContents();
  assert.ok(ticks.length >= 3 && ticks.length <= 5, ticks.join('|'));
  assert.ok(ticks.every((tick) => / kr$/.test(text(tick))), ticks.join('|'));
  assert.deepEqual(await cells(chart.locator('table thead tr')), [['Månad', 'Intäkter', 'Kostnader', 'Resultat']]);
  const rows = await cells(chart.locator('table tbody tr'));
  assert.equal(rows.length, 12);
  assert.deepEqual(rows.slice(-3), [
    ['Oktober', '8 400,00 kr', '0,00 kr', '8 400,00 kr'],
    ['November', '1 600,00 kr', '1 000,00 kr', '600,00 kr'],
    ['December', '0,00 kr', '500,00 kr', '-500,00 kr'],
  ]);
  // Resultatet står över grupperna med månaden i texten; den senaste månaden har alltid sin etikett.
  const notes = (await chart.locator('.zb-chart__note').allTextContents()).map(text);
  assert.ok(notes.length >= 1 && notes.every((n) => /^Resultat [a-zåäö]{3} -?[0-9 ]+,[0-9]{2} kr$/.test(n)), notes.join('|'));
  assert.equal(notes.at(-1), 'Resultat dec -500,00 kr');
  await notesAtOwnGroup(chart);
  // Verktygstipset visar båda serierna och resultatet.
  await groups.nth(10).locator('a.zb-chart__bar').first().focus();
  const tip = chart.locator('.zb-chart__tooltip');
  await tip.filter({ hasText: 'November' }).waitFor();
  assert.match(text(await tip.innerText()), /1 600,00 kr Intäkter 1 000,00 kr Kostnader 600,00 kr Resultat/);

  // Också i 390 px står den senaste etiketten vid sin egen grupp.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(() => document.querySelector('figure[aria-label="Intäkter och kostnader per månad i år"] svg')
    .getAttribute('viewBox').split(' ')[2] < 400);
  await notesAtOwnGroup(chart);
  await page.setViewportSize({ width: 1280, height: 800 });
  await groups.nth(10).locator('a.zb-chart__bar').nth(1).click();
  await page.locator('.zb-exp__body[data-state="ok"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/kostnader?m=2026-11');
  assert.equal(ore(await page.locator('.zb-exp__sum', { hasText: 'Exkl. moms' }).locator('.zb-dash__value').innerText()), 100000);
  assert.deepEqual(app.errors, []);
});

test('översikt: månad med bara kreditfaktura ger stapel under nollinjen och negativt resultat', async (t) => {
  const credit = invoice(104, 1, 'issued', -100000, { invoice_date: '2026-03-10', is_credit_note: true, number: 104 });
  const app = await open(t, { drive: 'connected', invoices: [...INVOICES, credit] });
  const { page } = app;
  await costsReady(page);
  const chart = page.getByRole('figure', { name: REVENUE_CHART });
  assert.deepEqual((await cells(chart.locator('table tbody tr')))[2], ['Mars', '-800,00 kr', '100,00 kr', '-900,00 kr']);
  const ticks = (await chart.locator('.zb-chart__ytick').allTextContents()).map(text);
  assert.ok(ticks.some((tick) => tick.startsWith('-')) && ticks.includes('0,00 kr'), ticks.join('|'));
  // Stapeln börjar vid nollinjen och går nedåt.
  const [zero, box] = await chart.locator('.zb-chart__group').nth(2).evaluate((g) => {
    const line = g.ownerSVGElement.querySelector('.zb-chart__zero');
    const mark = g.querySelector('a.zb-chart__bar .zb-chart__mark').getBBox();
    return [Number(line.getAttribute('y1')), { top: mark.y, bottom: mark.y + mark.height }];
  });
  assert.ok(Math.abs(box.top - zero) <= 1 && box.bottom > zero + 5, JSON.stringify({ zero, box }));
  // Summan på Fakturor för mars är samma intäkt.
  await chart.locator('.zb-chart__group').nth(2).getByRole('link', { name: 'Mars, Intäkter: -800,00 kr' }).click();
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026-03"]').waitFor();
  assert.equal(text(await page.locator('.zb-invoices__revenueline').innerText()), 'Intäkt exkl. moms mars 2026: -800,00 kr');
  assert.deepEqual(app.errors, []);
});

test('översikt: utan Drive visas Anslut Drive och inget resultatbelopp, resten av sidan fungerar', async (t) => {
  const noResult = async (page) => {
    assert.equal(await card(page, 'Resultat i år').count(), 0);
    assert.equal(await card(page, 'Kostnader i år').count(), 0);
    assert.equal(await page.locator('.zb-chart__group').count(), 0);
    assert.doesNotMatch(await page.locator('.zb-dash').innerText(), /Resultat/);
    // Databasens del är som vanligt.
    assert.equal(await cardText(page, 'Betalt i år'), 'BETALT I ÅR 4 500,00 kr inkl. moms');
    assert.equal(await page.getByRole('figure', { name: 'Timmar per månad i år' }).locator('a.zb-chart__bar').count(), 12);
  };

  const app = await open(t, { drive: 'disconnected' });
  const { page } = app;
  await costsReady(page, 'not_connected');
  const boxes = page.locator('.zb-dash__drive');
  assert.equal(await boxes.count(), 2); // raden med korten och diagrammet
  assert.equal(text(await boxes.nth(0).innerText()), 'Drive är inte anslutet, så det här visas inte: kostnader och resultat, '
    + 'Pengar i bolaget, Prognos och mål, Kommande datum och Uppdrag. Anslutningen gäller ungefär en timme i taget. Anslut Drive');
  assert.equal(text(await boxes.nth(1).innerText()), 'Anslut Drive för att se kostnader och resultat. Anslut Drive');
  await noResult(page);
  assert.deepEqual(app.google.requests.filter((r) => r.host === 'sheets.googleapis.com'), []);
  await boxes.first().getByRole('button', { name: 'Anslut Drive' }).click();
  await costsReady(page);
  assert.equal(await cardText(page, 'Kostnader i år'), 'KOSTNADER I ÅR 1 600,00 kr exkl. moms 1 rad behöver rättas');
  assert.equal(await page.locator('.zb-chart__group').count(), 12);
  assert.equal(await page.locator('.zb-dash__drive').count(), 0);

  const unset = await open(t);
  await costsReady(unset.page, 'not_configured');
  assert.equal(text(await unset.page.locator('.zb-dash__drive').first().innerText()), 'Välj kalkylarket och kvittomappen i Inställningar.');
  assert.equal(await unset.page.locator('.zb-dash__drive').first().getByRole('link', { name: 'Inställningar' }).getAttribute('href'), '#/installningar');
  await noResult(unset.page);

  const noClient = await open(t, { drive: 'disconnected', googleClientId: '' });
  await costsReady(noClient.page, 'not_configured');
  assert.equal(text(await noClient.page.locator('.zb-dash__drive').first().innerText()), 'Google-inloggningen är inte inställd än. Se Inställningar.');
  await noResult(noClient.page);

  let down = true;
  const failing = await open(t, { drive: 'connected', sheets: () => (down ? { status: 500, json: {} } : { json: { values: COSTS } }) });
  await costsReady(failing.page, 'error');
  assert.equal(text(await failing.page.locator('.zb-dash__drive').first().innerText()), `Det gick inte att nå Google Drive. Försök igen ${ALSO_MISSING}`);
  await noResult(failing.page);
  down = false;
  await failing.page.locator('.zb-dash__drive').first().getByRole('button', { name: 'Försök igen' }).click();
  await costsReady(failing.page);

  const headers = await open(t, { drive: 'connected', sheets: () => ({ json: { values: [['Datum', 'Leverantör', 'Belopp inkl. moms']] } }) });
  await costsReady(headers.page, 'missing_headers');
  assert.equal(text(await headers.page.locator('.zb-dash__drive').first().innerText()), `Fliken Kostnader saknar rubrikerna: Momssats. ${ALSO_MISSING}`);
  await noResult(headers.page);
  for (const a of [app, unset, noClient, failing, headers]) assert.deepEqual(a.errors, []);
});

test('översikt: ett oväntat fel vid läsningen eller ritningen visar Något gick fel och Försök igen', async (t) => {
  const failed = async (app) => {
    await costsReady(app.page, 'failed');
    const boxes = app.page.locator('.zb-dash__drive');
    assert.equal(await boxes.count(), 2);
    assert.equal(text(await boxes.first().innerText()), `Något gick fel. Försök igen. Försök igen ${ALSO_MISSING}`);
    assert.equal(await app.page.getByText('Läser kostnader från Drive…').count(), 0);
    assert.doesNotMatch(await app.page.locator('.zb-dash').innerText(), /Resultat/);
    assert.match(await cardText(app.page, 'Denna vecka'), /13,5 h/);
  };
  // Drive svarar med en fil utan namn: kontrollerna i loadExpenses kastar något annat än ett GoogleError.
  let broken = true;
  const reading = await open(t, {
    drive: 'connected',
    googleDrive: () => ({ json: { files: broken ? [{ id: 'FiL_009-iiiiiiii', name: null, mimeType: 'application/pdf' }] : [] } }),
  });
  await failed(reading);
  broken = false;
  await reading.page.locator('.zb-dash__drive').first().getByRole('button', { name: 'Försök igen' }).click();
  await costsReady(reading.page);
  // Ett belopp som inte går att visa: ritningen kastar, och rutan ersätter Läser kostnader.
  const huge = invoice(105, 1, 'paid', 100000, { invoice_date: '2026-11-02', paid_date: '2026-11-03', amount_ex_vat_ore: 2 ** 53 });
  const drawing = await open(t, { drive: 'connected', invoices: [...INVOICES, huge] });
  await failed(drawing);
  for (const app of [reading, drawing]) assert.deepEqual(app.errors, []);
});

test('översikt: Drive läses efter att databasens del ritats', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = await open(t, { drive: 'connected', sheets: async () => { await gate; return { json: { values: COSTS } }; } });
  const { page } = app;
  await ready(page);
  await page.getByRole('status').filter({ hasText: 'Läser kostnader från Drive…' }).waitFor();
  assert.equal(await page.locator('.zb-dash[data-costs="loading"]').count(), 1);
  assert.match(await cardText(page, 'Denna vecka'), /13,5 h/);
  assert.doesNotMatch(await page.locator('.zb-dash').innerText(), /Resultat/);
  release();
  await costsReady(page);
  assert.equal(await page.getByText('Läser kostnader från Drive…').count(), 0);
});

test('översikt: felrader visar N rader behöver rättas med länk till Att rätta', async (t) => {
  const two = [...COSTS, [serial('2026-06-01'), 'Felbutiken 2', 0, 25, 'Övrigt', '']];
  const app = await open(t, { drive: 'connected', sheets: () => ({ json: { values: two } }) });
  const { page } = app;
  await costsReady(page);
  const link = card(page, 'Kostnader i år').getByRole('link', { name: '2 rader behöver rättas' });
  assert.equal(await link.getAttribute('href'), '#/kostnader?ar=2026&visa=att-ratta');
  await link.click();
  await page.waitForFunction(() => document.activeElement?.id === 'att-ratta');

  // Utan felrader finns ingen sådan länk.
  const clean = await open(t, { drive: 'connected', sheets: () => ({ json: { values: COSTS.filter((r) => r[1] !== 'Felbutiken') } }) });
  await costsReady(clean.page);
  assert.equal(await cardText(clean.page, 'Kostnader i år'), 'KOSTNADER I ÅR 1 600,00 kr exkl. moms');
  assert.deepEqual(app.errors, []);
});

test('översikt: befintliga diagram är oförändrade (stapelantal och etiketter)', async (t) => {
  const figures = async (page) => Promise.all(['Timmar per vecka', 'Timmar per månad i år'].map((name) => page.getByRole('figure', { name })
    .evaluate((f) => ({
      bars: [...f.querySelectorAll('a.zb-chart__bar')].map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]),
      groups: f.querySelectorAll('.zb-chart__group').length,
      zero: f.querySelectorAll('.zb-chart__zero').length,
      notes: f.querySelectorAll('.zb-chart__note').length,
      values: [...f.querySelectorAll('.zb-chart__value')].map((v) => v.textContent),
      ticks: [...f.querySelectorAll('.zb-chart__ytick')].map((v) => v.textContent),
      head: [...f.querySelectorAll('thead th')].map((th) => th.textContent),
      svg: f.querySelector('svg').outerHTML,
    }))));
  const without = await open(t);
  await costsReady(without.page, 'not_configured');
  const connected = await open(t, { drive: 'connected' });
  await costsReady(connected.page);
  const [weekly, monthly] = await figures(connected.page);
  assert.deepEqual([weekly, monthly], await figures(without.page));
  assert.equal(weekly.bars.length, 26);
  assert.equal(monthly.bars.length, 12);
  assert.deepEqual([weekly.groups, weekly.zero, weekly.notes, monthly.groups, monthly.zero, monthly.notes], [0, 0, 0, 0, 0, 0]);
  assert.ok(weekly.values.length >= 1 && weekly.values.length <= 2, weekly.values.join('|'));
  assert.deepEqual(monthly.head, ['Månad', 'Fakturerad', 'Ej fakturerad (även utkast)', 'Totalt']);
  assert.deepEqual(weekly.ticks[0], '0 h');
});

// ---- Nya dagar i dagboken (Drive) ----

const DIARY_HEADER = ['Datum', 'Kund', 'Timmar', 'Anteckningar', 'Status'];
const diaryRow = (date, customer, hours) => [serial(date), customer, hours, '- påhittat arbete', ''];
// 2026-12-01 för Kund AB finns redan i appen (ENTRIES). De två andra är nya.
const DIARY_SAME = [DIARY_HEADER, diaryRow('2026-12-01', 'Kund AB', 7.5)];
const DIARY_TWO_NEW = [...DIARY_SAME, diaryRow('2026-12-04', 'Kund AB', 4), diaryRow('2026-12-05', 'Exempelbolaget AB', 6)];
/** Svarar med dagboken på fliken Dagbok och med kostnaderna på alla andra. */
const sheetsWith = (diary) => (req) => (decodeURIComponent(req.url).includes("'Dagbok'") ? { json: { values: diary } } : { json: { values: COSTS } });
const diaryCalls = (app) => app.google.requests.filter((r) => r.host === 'sheets.googleapis.com' && decodeURIComponent(r.url).includes("'Dagbok'"));
/** Läsningen av dagboken är klar: data-diary är none (ingen rad), shown (en rad) eller loading. */
const diaryDone = (page, state) => page.locator(`.zb-dash[data-state="ready"][data-diary="${state}"]`).waitFor();
const diaryLink = (page, name) => page.getByRole('link', { name });

test('översikt: två nya dagar i dagboken ger en länk som hämtar och visar sammanfattningen i Import', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: sheetsWith(DIARY_TWO_NEW) });
  const { page } = app;
  await costsReady(page);
  const link = diaryLink(page, '2 nya dagar i dagboken – Importera');
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), '#/tid/import?hamta=1');
  // Raden ligger högst upp, före korten, och bara en gång.
  assert.equal(await page.locator('.zb-dash > :nth-child(2)').innerText(), '2 nya dagar i dagboken – Importera');
  assert.equal(await page.getByText('nya dagar i dagboken').count(), 1);
  assert.match(await cardText(page, 'Denna vecka'), /13,5 h/);
  await link.click();
  await page.getByRole('heading', { name: 'Importera dagbok' }).waitFor();
  await page.getByText('2 nya dagar').first().waitFor();
  await page.getByRole('region', { name: 'Importera' }).waitFor();
  assert.equal(diaryCalls(app).length, 2); // en från Översikt och en från Import
  assert.deepEqual(app.errors, []);
});

test('översikt: en ny dag i dagboken står i singular', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: sheetsWith([...DIARY_SAME, diaryRow('2026-12-04', 'Kund AB', 4)]) });
  await diaryLink(app.page, '1 ny dag i dagboken – Importera').waitFor();
  assert.deepEqual(app.errors, []);
});

test('översikt: inga nya dagar i dagboken ger ingen rad', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: sheetsWith(DIARY_SAME) });
  await costsReady(app.page);
  await diaryDone(app.page, 'none');
  assert.equal(await app.page.getByText('i dagboken').count(), 0);
  assert.equal(await app.page.locator('.zb-dash > :nth-child(2)').evaluate((n) => n.classList.contains('zb-dash__todo')), true);
  assert.deepEqual(app.errors, []);
});

test('översikt: inte ansluten eller inte inställt ger ingen rad och dagboken läses inte', async (t) => {
  const disconnected = await open(t, { drive: 'disconnected', sheets: sheetsWith(DIARY_TWO_NEW) });
  const unset = await open(t, { sheets: sheetsWith(DIARY_TWO_NEW) });
  for (const app of [disconnected, unset]) {
    await costsReady(app.page, app === disconnected ? 'not_connected' : 'not_configured');
    await diaryDone(app.page, 'none');
    assert.equal(await app.page.getByText('i dagboken').count(), 0);
    assert.deepEqual(diaryCalls(app), []);
    assert.deepEqual(app.google.requests.filter((r) => r.host === 'sheets.googleapis.com'), []);
    assert.deepEqual(app.errors, []);
  }
});

test('översikt: 401 vid läsningen av Dagbok ger ingen rad, och kostnaderna visas som förut', async (t) => {
  const sheets = (req) => (decodeURIComponent(req.url).includes("'Dagbok'") ? { status: 401, json: {} } : { json: { values: COSTS } });
  const app = await open(t, { drive: 'connected', sheets });
  const { page } = app;
  await costsReady(page);
  await diaryDone(page, 'none');
  assert.equal(await page.getByText('i dagboken').count(), 0);
  assert.equal(await cardText(page, 'Kostnader i år'), 'KOSTNADER I ÅR 1 600,00 kr exkl. moms 1 rad behöver rättas');
  assert.deepEqual(app.errors, []);
});

test('översikt: saknade rubriker i Dagbok och ett fel i databasen ger ingen rad och inga sidfel', async (t) => {
  const missing = await open(t, { drive: 'connected', sheets: sheetsWith([['Datum', 'Kund']]) });
  // Databasen svarar fel på just dagbokens läsning av tiden: loadDiary kastar något som inte är ett GoogleError.
  const broken = await open(t, {
    drive: 'connected', sheets: sheetsWith(DIARY_TWO_NEW),
    extraRoutes: [{ path: /^\/rest\/v1\/time_entries\?select=date,minutes,projects\(customers\(name\)\)&/, reply: () => ({ status: 500, json: { message: 'trasigt' } }) }],
  });
  for (const app of [missing, broken]) {
    await costsReady(app.page);
    await diaryDone(app.page, 'none');
    assert.equal(await app.page.getByText('i dagboken').count(), 0);
    assert.equal(await app.page.locator('.zb-dash').getAttribute('data-state'), 'ready');
    assert.deepEqual(app.errors, []);
  }
});

test('översikt: Anslut Drive läser också dagboken, och raden finns en gång', async (t) => {
  const app = await open(t, { drive: 'disconnected', sheets: sheetsWith(DIARY_TWO_NEW) });
  const { page } = app;
  await costsReady(page, 'not_connected');
  await diaryDone(page, 'none');
  assert.equal(await page.getByText('i dagboken').count(), 0);
  await page.locator('.zb-dash__drive').first().getByRole('button', { name: 'Anslut Drive' }).click();
  await costsReady(page);
  await diaryDone(page, 'shown');
  assert.equal(await page.getByText('2 nya dagar i dagboken – Importera').count(), 1);
  assert.equal(await page.locator('.zb-dash__diary').count(), 1);
  assert.deepEqual(app.errors, []);
});

test('översikt: 401 och sedan Anslut Drive igen ger raden en gång', async (t) => {
  let denied = true;
  const sheets = (req) => (denied ? { status: 401, json: {} } : sheetsWith(DIARY_TWO_NEW)(req));
  const app = await open(t, { drive: 'connected', sheets });
  const { page } = app;
  await costsReady(page, 'error');
  await diaryDone(page, 'none');
  assert.equal(await page.locator('.zb-dash__diary').count(), 0);
  denied = false;
  await page.locator('.zb-dash__drive').first().getByRole('button', { name: /Anslut Drive/ }).click();
  await costsReady(page);
  await diaryDone(page, 'shown');
  assert.equal(await page.locator('.zb-dash__diary').count(), 1);
  assert.equal(await page.getByText('2 nya dagar i dagboken – Importera').count(), 1);
  assert.deepEqual(app.errors, []);
});

// ---- Pengar i bolaget (Drive: flikarna Saldo och Skatt) ----

/** formatKronor med vanliga mellanslag, som texten jämförs efter text(). */
const kr = (ore) => text(formatKronor(ore));
const BALANCE_HEADER = ['Datum', 'Saldo'];
const TAX_HEADER = ['Datum', 'Belopp', 'Avser', 'År'];
const BALANCE_OK = [BALANCE_HEADER, [serial('2026-12-01'), 300000]];
const TAX_OK = [TAX_HEADER, [serial('2026-06-12'), 100, 'Preliminärskatt', 2026], ['2026-02-12', '1 000,00 kr', '  MOMS ', 2025]];
const MISSING_TAB = { status: 400, json: { error: { message: 'Unable to parse range: Skatt!A1:Z' } } };
/** Svarar per flik: Saldo, Skatt och Dagbok för sig, och kostnaderna på alla andra. En flik som är null saknas i arket. */
const CALENDAR_HEADER = ['Datum', 'Vad', 'Klar', 'Länk', 'Anteckning'];
const GOALS_HEADER = ['År', 'Intäktsmål', 'Timmar per vecka', 'Lediga dagar kvar', 'Preliminärskatt per månad', 'Anteckning'];
const GOALS_OK = [GOALS_HEADER, [2026, '1 200 000 kr', '37,5', 5, 3000, 'Påhittad anteckning']];
const ASSIGNMENTS_HEADER = ['Kund', 'Uppdrag', 'Start', 'Slut', 'Påminn dagar innan', 'Avtal', 'Anteckning'];
const moneySheets = ({ saldo = BALANCE_OK, skatt = TAX_OK, kalender = [CALENDAR_HEADER], mal = GOALS_OK, uppdrag = [ASSIGNMENTS_HEADER] } = {}) => (req) => {
  const url = decodeURIComponent(req.url);
  const tab = ['Saldo', 'Skatt', 'Dagbok', 'Bolagskalender', 'Mål', 'Uppdrag'].find((name) => url.includes(`'${name}'`));
  if (tab === undefined) return { json: { values: COSTS } };
  const values = { Saldo: saldo, Skatt: skatt, Dagbok: [DIARY_HEADER], Bolagskalender: kalender, Mål: mal, Uppdrag: uppdrag }[tab];
  return values === null ? MISSING_TAB : { json: { values } };
};
const moneyDone = (page, state = 'ok') => page.locator(`.zb-dash[data-state="ready"] .zb-dash__money[data-money="${state}"]`).waitFor();
const moneyText = async (page) => text(await page.locator('.zb-dash__money').innerText());
/** Förväntat resultat ur kärnan, med samma fakturor och kostnader som sidan visar. */
function expectedMoney(saldo = BALANCE_OK, skatt = TAX_OK) {
  const parsed = parseExpenseSheet(COSTS);
  const { rows: expenseRows } = checkExpenses(parsed.rows, [], '2026-12-03');
  return companyMoney({
    invoices: INVOICES, expenseRows, today: '2026-12-03',
    balances: parseBalanceSheet(saldo, '2026-12-03').rows, taxPayments: parseTaxSheet(skatt).rows,
  });
}
const driveCalls = (app) => app.google.requests.filter((r) => r.host === 'www.googleapis.com' && r.path.startsWith('/drive/v3/files'));

test('Pengar i bolaget: total och delar med belopp ur kärnan, momslänk och fast not', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets() });
  const { page } = app;
  await moneyDone(page);
  const m = expectedMoney();
  assert.ok(m.vat.length > 0 && m.tax.length > 0 && m.freeOre !== null);
  const parts = [`Fritt att använda ${kr(m.freeOre)}`, `Saldo på företagskontot 2026-12-01 ${kr(m.balance.ore)}`];
  for (const v of m.vat) parts.push(`Moms ${v.year} att betala ${kr(-v.remainingOre)}`);
  for (const x of m.tax) {
    parts.push(`Bolagsskatt ${x.year}, uppskattad ${kr(-x.remainingOre)}`);
    parts.push(`20,6 % av resultatet ${kr(x.resultOre)}${x.paidOre === 0 ? '' : `, minus betald skatt ${kr(x.paidOre)}`}`);
  }
  const shown = await moneyText(page);
  let at = 0;
  for (const part of ['Pengar i bolaget', ...parts]) {
    const found = shown.indexOf(part, at);
    assert.ok(found >= 0, `${part} saknas i: ${shown}`);
    at = found + part.length;
  }
  assert.ok(shown.endsWith('Uppskattning. Lön, arbetsgivaravgifter och annat som inte finns i appen räknas inte. Stäm av med Eva.'));
  assert.equal(await page.getByRole('heading', { name: 'Pengar i bolaget' }).count(), 1);
  assert.equal(await page.getByRole('region', { name: 'Pengar i bolaget' }).count(), 1);
  const link = page.locator('.zb-dash__money').getByRole('link', { name: `Moms ${m.vat[0].year} att betala` });
  assert.equal(await link.getAttribute('href'), `#/moms?ar=${m.vat[0].year}`);
  assert.equal(await page.locator('.zb-dash__value--negative').count(), 0);
  assert.equal(await page.locator('.zb-dash__costs + .zb-dash__money').count(), 1); // direkt efter kostnadsrutan
  assert.deepEqual(app.errors, []);
});

test('Pengar i bolaget: minus betald skatt utelämnas när inget är betalt', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ skatt: [TAX_HEADER] }) });
  await moneyDone(app.page);
  const m = expectedMoney(BALANCE_OK, [TAX_HEADER]);
  assert.equal(m.tax[0].paidOre, 0);
  const shown = await moneyText(app.page);
  assert.ok(shown.includes(`20,6 % av resultatet ${kr(m.tax[0].resultOre)}`));
  assert.ok(!shown.includes('minus betald'));
  assert.deepEqual(app.errors, []);
});

test('Pengar i bolaget: ett saldo som är 40 dagar gammalt visar påminnelsen', async (t) => {
  const old = [BALANCE_HEADER, [serial('2026-10-24'), 300000]];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ saldo: old }) });
  await moneyDone(app.page);
  const shown = await moneyText(app.page);
  assert.ok(shown.includes('Saldot är från 2026-10-24. Skriv in ett nytt i fliken Saldo.'));
  assert.ok(shown.includes('Saldo på företagskontot 2026-10-24'));
  assert.ok(shown.includes(`Fritt att använda ${kr(expectedMoney(old).freeOre)}`));
  const fresh = await open(t, { drive: 'connected', sheets: moneySheets() });
  await moneyDone(fresh.page);
  assert.ok(!(await moneyText(fresh.page)).includes('Saldot är från'));
  assert.deepEqual([app.errors, fresh.errors], [[], []]);
});

test('Pengar i bolaget: skattebetalning efter saldots datum ger en förklarande rad, annars ingen', async (t) => {
  const later = [TAX_HEADER, [serial('2026-12-05'), 100, 'Preliminärskatt', 2026]];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ skatt: later }) });
  await moneyDone(app.page);
  const text = 'Skattebetalningar efter 2026-12-01 räknas när du skriver in ett nytt saldo.';
  assert.ok((await moneyText(app.page)).includes(text));
  assert.equal(await app.page.locator('.zb-dash__money p.zb-body', { hasText: text }).count(), 1);
  const plain = await open(t, { drive: 'connected', sheets: moneySheets() });
  await moneyDone(plain.page);
  assert.ok(!(await moneyText(plain.page)).includes('Skattebetalningar efter'));
  assert.deepEqual([app.errors, plain.errors], [[], []]);
});

test('Pengar i bolaget: utan giltigt saldo visas en uppmaning, ingen total, men moms och skatt', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ saldo: [BALANCE_HEADER] }) });
  await moneyDone(app.page);
  const shown = await moneyText(app.page);
  assert.ok(shown.includes('Skriv in saldot på företagskontot i fliken Saldo (rubrikerna Datum och Saldo).'));
  assert.ok(!shown.includes('Fritt att använda'));
  const m = expectedMoney([BALANCE_HEADER]);
  assert.ok(shown.includes(`Moms ${m.vat[0].year} att betala ${kr(-m.vat[0].remainingOre)}`));
  assert.ok(shown.includes(`Bolagsskatt ${m.tax[0].year}, uppskattad`));
  assert.deepEqual(app.errors, []);
});

test('Pengar i bolaget: ett negativt fritt belopp får varningsfärgen', async (t) => {
  const low = [BALANCE_HEADER, [serial('2026-12-01'), 100]];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ saldo: low }) });
  await moneyDone(app.page);
  const m = expectedMoney(low);
  assert.ok(m.freeOre < 0);
  const total = app.page.locator('.zb-dash__value--negative');
  assert.equal(text(await total.innerText()), kr(m.freeOre));
  const colors = await app.page.evaluate(() => {
    const probe = document.createElement('span');
    probe.className = 'zb-invoices__status--overdue';
    document.body.append(probe);
    const overdue = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(document.querySelector('.zb-dash__value--negative')).color, overdue];
  });
  assert.equal(colors[0], colors[1]);
  assert.deepEqual(app.errors, []);
});

test('Pengar i bolaget: saknad flik Skatt visar sin text utan total, och resten av Översikt fungerar', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ skatt: null }) });
  await moneyDone(app.page, 'missing_tab');
  const shown = await moneyText(app.page);
  assert.ok(shown.includes('Skapa fliken Skatt i kalkylarket med rubrikerna Datum, Belopp, Avser och År.'));
  assert.ok(!shown.includes('Fritt att använda'));
  assert.ok(!shown.includes('Fliken Kostnader finns inte'));
  assert.equal(await cardText(app.page, 'Kostnader i år'), 'KOSTNADER I ÅR 1 600,00 kr exkl. moms 1 rad behöver rättas');
  const noBalance = await open(t, { drive: 'connected', sheets: moneySheets({ saldo: null }) });
  await moneyDone(noBalance.page, 'missing_tab');
  assert.ok((await moneyText(noBalance.page)).includes('Skapa fliken Saldo i kalkylarket med rubrikerna Datum och Saldo.'));
  assert.deepEqual([app.errors, noBalance.errors], [[], []]);
});

test('Pengar i bolaget: saknade rubriker och andra fel visas som i Drive-rutan', async (t) => {
  const headers = await open(t, { drive: 'connected', sheets: moneySheets({ skatt: [['Datum', 'Belopp']] }) });
  await moneyDone(headers.page, 'missing_headers');
  assert.ok((await moneyText(headers.page)).includes('Fliken Skatt saknar rubrikerna: Avser, År. Rubrikerna ska stå på första raden.'));
  const failing = await open(t, {
    drive: 'connected',
    sheets: (req) => (decodeURIComponent(req.url).includes("'Saldo'") ? { status: 500, json: {} } : { json: { values: COSTS } }),
  });
  await moneyDone(failing.page, 'error');
  assert.equal(await failing.page.locator('.zb-dash__money').getByRole('button', { name: 'Försök igen' }).count(), 1);
  assert.deepEqual([headers.errors, failing.errors], [[], []]);
});

test('Pengar i bolaget: en rad med fel listas med rad och flik, och övriga rader räknas', async (t) => {
  const skatt = [TAX_HEADER, [serial('2026-06-12'), 100, 'Preliminärskatt', 2026], [serial('2026-06-13'), 500, 'Dricks', 2026]];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ skatt }) });
  await moneyDone(app.page);
  const items = await app.page.locator('.zb-dash__moneyproblems li').allInnerTexts();
  assert.deepEqual(items.map(text), ['Rad 3 i fliken Skatt: Avser ska vara Moms, Preliminärskatt eller Bolagsskatt.']);
  assert.ok((await moneyText(app.page)).includes(`Fritt att använda ${kr(expectedMoney(BALANCE_OK, skatt).freeOre)}`));
  assert.deepEqual(app.errors, []);
});

test('Pengar i bolaget: utan Drive finns inget avsnitt, och kostnadsrutan säger Anslut Drive', async (t) => {
  const disconnected = await open(t, { drive: 'disconnected', sheets: moneySheets() });
  const unset = await open(t, { sheets: moneySheets() });
  await costsReady(disconnected.page, 'not_connected');
  await costsReady(unset.page, 'not_configured');
  for (const app of [disconnected, unset]) {
    assert.equal(await app.page.getByRole('heading', { name: 'Pengar i bolaget' }).count(), 0);
    assert.equal(await app.page.locator('.zb-dash__money[hidden]').count(), 1);
    assert.equal(await app.page.locator('.zb-dash__money:not([hidden])').count(), 0);
    assert.deepEqual(app.google.requests.filter((r) => r.host === 'sheets.googleapis.com'), []);
    assert.deepEqual(app.errors, []);
  }
  await disconnected.page.getByRole('button', { name: 'Anslut Drive' }).first().waitFor();
});

test('Pengar i bolaget: kvittomappen listas en gång', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets() });
  await moneyDone(app.page);
  assert.equal(driveCalls(app).length, 1);
  assert.deepEqual(app.errors, []);
});


// ---- Kommande datum (Drive: fliken Bolagskalender) ----

const calendarDone = (page, state = 'ok') => page.locator(`.zb-dash[data-state="ready"] .zb-dash__calendar[data-calendar="${state}"]`).waitFor();
const calendarText = async (page) => text(await page.locator('.zb-dash__calendar').innerText());
const CALENDAR_ROWS = [
  CALENDAR_HEADER,
  [serial('2026-12-23'), 'Deklarera moms', '', 'https://example.com/moms', 'Påhittad anteckning'],
  [serial('2026-11-20'), 'Betala skatt', 'FALSE', 'javascript:alert(1)', ''],
  ['2026-12-03', 'Ring Kund AB', '', '', ''],
  ['2026-12-10', 'Klar sak', true, '', ''],
  ['2027-03-01', 'Långt fram', '', '', ''],
  ['2027-04-01', 'Ännu längre fram', '', '', ''],
];

test('Kommande datum: ordning, texter, stilar och "N datum senare"', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: CALENDAR_ROWS }) });
  await calendarDone(app.page);
  const items = app.page.locator('.zb-dash__calendar li');
  assert.equal(await items.count(), 3);
  const first = text(await items.nth(0).innerText());
  assert.ok(first.startsWith('2026-11-20 13 dagar sedan Betala skatt'), first);
  assert.ok(text(await items.nth(1).innerText()).startsWith('2026-12-03 idag Ring Kund AB'));
  const third = text(await items.nth(2).innerText());
  assert.ok(third.startsWith('2026-12-23 om 20 dagar Deklarera moms Öppna'), third);
  assert.ok(third.endsWith('Påhittad anteckning'), third);
  assert.equal(await app.page.locator('.zb-dash__calendar .zb-dash__date--overdue').count(), 1);
  assert.equal(await items.nth(0).locator('.zb-dash__date--overdue').count(), 1);
  assert.equal(await app.page.locator('.zb-dash__calendar .zb-dash__date--soon').count(), 1);
  assert.equal(await items.nth(1).locator('.zb-dash__date--soon').count(), 1);
  const body = await calendarText(app.page);
  assert.ok(body.startsWith('Kommande datum'), body);
  assert.ok(body.includes('2 datum senare.'), body);
  assert.ok(!body.includes('Klar sak'));
  assert.deepEqual(app.errors, []);
});

test('Kommande datum: Öppna finns bara för https och öppnas i en ny flik med noopener', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: CALENDAR_ROWS }) });
  await calendarDone(app.page);
  const links = app.page.locator('.zb-dash__calendar a');
  assert.equal(await links.count(), 1);
  assert.equal(text(await links.first().innerText()), 'Öppna');
  assert.equal(await links.first().getAttribute('href'), 'https://example.com/moms');
  assert.equal(await links.first().getAttribute('target'), '_blank');
  assert.match(await links.first().getAttribute('rel'), /noopener/);
  assert.deepEqual(app.errors, []);
});

test('Kommande datum: rader med bara kryssrutor ger inga fel, och långa fellistor kortas', async (t) => {
  const boxes = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: [CALENDAR_HEADER, ['2027-06-01', 'Långt fram', false, '', ''], ['', '', false], ['', '', 'FALSE'], ['', '', false]] }) });
  await calendarDone(boxes.page);
  assert.equal(await boxes.page.locator('.zb-dash__moneyproblems li').count(), 0);
  const bad = Array.from({ length: 8 }, () => ['tisdag', 'Något', false, '', '']);
  const many = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: [CALENDAR_HEADER, ...bad] }) });
  await calendarDone(many.page);
  const items = (await many.page.locator('.zb-dash__moneyproblems li').allInnerTexts()).map((s) => s.trim());
  assert.equal(items.length, 6, items.join('|'));
  assert.ok(items[0].startsWith('Rad 2 i fliken Bolagskalender: '), items[0]);
  assert.equal(items[5], '… och 3 rader till med fel.');
  for (const app of [boxes, many]) assert.deepEqual(app.errors, []);
});

test('Kommande datum: saknad flik, inga datum och radfel', async (t) => {
  const missing = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: null }) });
  await calendarDone(missing.page, 'missing_tab');
  assert.ok((await calendarText(missing.page)).includes('Skapa fliken Bolagskalender i kalkylarket med rubrikerna Datum och Vad.'));
  const none = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: [CALENDAR_HEADER, ['2027-06-01', 'Långt fram', '', '', '']] }) });
  await calendarDone(none.page);
  const body = await calendarText(none.page);
  assert.ok(body.includes('Inga datum de närmaste 60 dagarna.'), body);
  assert.ok(body.includes('1 datum senare.'), body);
  const bad = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: [CALENDAR_HEADER, ['tisdag', 'Något', '', '', '']] }) });
  await calendarDone(bad.page);
  assert.ok((await calendarText(bad.page)).includes('Rad 2 i fliken Bolagskalender: '));
  const headers = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: [['Datum']] }) });
  await calendarDone(headers.page, 'missing_headers');
  assert.ok((await calendarText(headers.page)).includes('Fliken Bolagskalender saknar rubrikerna: Vad.'));
  for (const app of [missing, none, bad, headers]) assert.deepEqual(app.errors, []);
});

test('Kommande datum: ritas även när Kostnader svarar med fel, och utan Drive finns ingen ruta', async (t) => {
  const failing = await open(t, {
    drive: 'connected',
    sheets: (req) => (decodeURIComponent(req.url).includes("'Bolagskalender'")
      ? { json: { values: CALENDAR_ROWS } } : { status: 500, json: {} }),
  });
  await calendarDone(failing.page);
  assert.equal(await failing.page.locator('.zb-dash__calendar li').count(), 3);
  const off = await open(t, { drive: 'disconnected', sheets: moneySheets({ kalender: CALENDAR_ROWS }) });
  await costsReady(off.page, 'not_connected');
  assert.equal(await off.page.getByRole('heading', { name: 'Kommande datum' }).count(), 0);
  assert.equal(await off.page.locator('.zb-dash__calendar:not([hidden])').count(), 0);
});

test('Kommande datum: Anslut Drive i kostnadsrutan visar kalendern', async (t) => {
  const app = await open(t, { drive: 'disconnected', sheets: moneySheets({ kalender: CALENDAR_ROWS }) });
  await costsReady(app.page, 'not_connected');
  await app.page.locator('.zb-dash__drive').first().getByRole('button', { name: 'Anslut Drive' }).click();
  await calendarDone(app.page);
  assert.equal(await app.page.locator('.zb-dash__calendar li').count(), 3);
  assert.deepEqual(app.errors, []);
});

// ---- Prognos och mål (Drive: fliken Mål) ----

const forecastDone = (page, goals = 'ok') => page.locator(`.zb-dash[data-state="ready"] .zb-dash__forecast[data-forecast="ok"][data-goals="${goals}"]`).waitFor();
const forecastText = async (page) => text(await page.locator('.zb-dash__forecast').innerText());
/** ENTRIES som sidan ser dem (DashEntry), för att räkna förväntat värde i kärnan. */
const dashEntries = (entries = ENTRIES) => entries.map((e) => {
  const p = PROJECTS.find((x) => x.id === e.project_id);
  const c = CUSTOMERS.find((x) => x.id === p.customer_id);
  const inv = INVOICES.find((i) => i.id === e.invoice_id);
  return toDashEntry({ ...e, projects: { customer_id: p.customer_id, hourly_rate_ore: p.hourly_rate_ore, customers: { name: c.name, hourly_rate_ore: c.hourly_rate_ore } }, invoices: inv ? { status: inv.status } : null });
});
function expectedForecast({ mal = GOALS_OK, entries = ENTRIES, invoices = INVOICES } = {}) {
  const goal = goalForYear(parseGoalsSheet(mal).rows, 2026);
  const { rows: expenseRows } = checkExpenses(parseExpenseSheet(COSTS).rows, [], '2026-12-03');
  const input = { entries: dashEntries(entries), invoices, expenseRows, goal, today: '2026-12-03' };
  return { f: yearForecast(input), o: occupancy(input), goal };
}

test('Prognos och mål: belopp ur kärnan, mål, preliminärskatt, beläggning och plats på sidan', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets() });
  const { page } = app;
  await forecastDone(page);
  const { f, o } = expectedForecast();
  assert.ok(f.goalPercent !== null && f.prelimDiffOre !== null && f.rest.reason === 'ok' && f.rest.ore > 0 && f.notInvoicedOre > 0);
  const parts = [
    'Prognos och mål 2026', `Intäkter i år, prognos ${kr(f.revenueOre)}`, `Mål ${kr(f.goalRevenueOre)}, ${f.goalPercent} %`,
    `Arbetat hittills ${kr(f.workedOre)}`, `varav inte fakturerat ${kr(f.notInvoicedOre)}`, `Resten av året ${kr(f.rest.ore)}`,
    `${f.rest.days} arbetsdagar × ${formatHours(f.rest.minutesPerDay)} × ${kr(f.rest.rateOre)} per timme`,
    `Kostnader i år ${kr(-f.costOre)}`, `Resultat, prognos ${kr(f.resultOre)}`, `Bolagsskatt, prognos ${kr(f.taxOre)}`,
    `20,6 % av resultatet. Debiterad preliminärskatt för året ${kr(f.prelimYearOre)}. Prognosen är ${kr(Math.abs(f.prelimDiffOre))} ${f.prelimDiffOre > 0 ? 'högre' : 'lägre'} än så.`,
    `Beläggning i år ${o.percent} %`, `${formatHours(o.workedMinutes)} av ${formatHours(o.possibleMinutes)} möjliga sedan ${o.start}, 8 h per arbetsdag`,
    `Snitt de senaste 4 veckorna ${formatHours(o.recentWeekMinutes)} per vecka, mål ${formatHours(o.goalWeekMinutes)}`,
    'Prognos som räknar arbetad tid × pris på dagen arbetet gjordes. Stäm av med Eva om preliminärskatten behöver ändras.',
  ];
  const shown = await forecastText(page);
  let at = 0;
  for (const part of parts) {
    const found = shown.indexOf(part, at);
    assert.ok(found >= 0, `${part} saknas i: ${shown}`);
    at = found + part.length;
  }
  assert.equal(await page.getByRole('region', { name: 'Prognos och mål 2026' }).count(), 1);
  assert.equal(await page.locator('.zb-dash__money + .zb-dash__forecast + .zb-dash__calendar').count(), 1);
  assert.equal(await page.locator('.zb-dash__forecast .zb-dash__value').innerText().then(text), kr(f.revenueOre));
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: saknad flik Mål visar prognosen och raden om att skapa fliken, utan målrad', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ mal: null }) });
  await forecastDone(app.page, 'missing_tab');
  const shown = await forecastText(app.page);
  const { f } = expectedForecast({ mal: [GOALS_HEADER] });
  assert.ok(shown.includes('Skapa fliken Mål i kalkylarket med rubrikerna År, Intäktsmål och Timmar per vecka för att sätta mål.'));
  assert.ok(shown.includes(`Intäkter i år, prognos ${kr(f.revenueOre)}`));
  assert.ok(!shown.includes('Mål 1') && !/Mål [0-9]/.test(shown));
  assert.ok(!shown.includes('Debiterad preliminärskatt'));
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: ingen rad för året ger raden om att lägga till året', async (t) => {
  const mal = [GOALS_HEADER, [2025, 1000000, 35, '', '', '']];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ mal }) });
  await forecastDone(app.page);
  const shown = await forecastText(app.page);
  assert.ok(shown.includes('Lägg till en rad för 2026 i fliken Mål för att sätta mål.'));
  assert.ok(shown.includes(`Intäkter i år, prognos ${kr(expectedForecast({ mal }).f.revenueOre)}`));
  assert.ok(!/Mål [0-9]/.test(shown));
  assert.ok(shown.includes('(snitt de senaste 4 veckorna)'));
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: saknad rubrik År visar prognosen och rutan om rubriken', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ mal: [['Intäktsmål']] }) });
  await forecastDone(app.page, 'missing_headers');
  const shown = await forecastText(app.page);
  assert.ok(shown.includes('Fliken Mål saknar rubrikerna: År. Rubrikerna ska stå på första raden.'));
  assert.ok(shown.includes('Intäkter i år, prognos'));
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: utan läsbar flik Kostnader är avsnittet dolt', async (t) => {
  const app = await open(t, {
    drive: 'connected',
    sheets: (req) => (decodeURIComponent(req.url).includes("'Mål'") ? { json: { values: GOALS_OK } } : { status: 500, json: {} }),
  });
  await costsReady(app.page, 'error');
  assert.equal(await app.page.locator('.zb-dash__forecast[hidden]').count(), 1);
  assert.equal(await app.page.getByRole('heading', { name: 'Prognos och mål' }).count(), 0);
  const missing = await open(t, { drive: 'connected', sheets: (req) => (decodeURIComponent(req.url).includes("'Kostnader'") ? MISSING_TAB : moneySheets()(req)) });
  await missing.page.locator('.zb-dash[data-state="ready"]:not([data-costs="loading"])').waitFor();
  assert.notEqual(await missing.page.locator('.zb-dash').getAttribute('data-costs'), 'ok');
  assert.equal(await missing.page.locator('.zb-dash__forecast:not([hidden])').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: en rad med fel i Mål listas med radnummer', async (t) => {
  const mal = [GOALS_HEADER, [2026, 1000000, 90, '', '', '']];
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ mal }) });
  await forecastDone(app.page);
  const items = await app.page.locator('.zb-dash__forecast .zb-dash__moneyproblems li').allInnerTexts();
  assert.deepEqual(items.map(text), ['Rad 2 i fliken Mål: Timmar per vecka ska vara ett tal större än 0 och högst 80.']);
  assert.deepEqual(app.errors, []);
});

test('Prognos och mål: ett negativt resultat får samma färg som Fritt att använda när det är negativt', async (t) => {
  const low = [BALANCE_HEADER, [serial('2026-12-01'), 100]];
  const app = await open(t, { drive: 'connected', entries: [], invoices: [], sheets: moneySheets({ saldo: low, mal: [GOALS_HEADER] }) });
  await forecastDone(app.page);
  const { f } = expectedForecast({ mal: [GOALS_HEADER], entries: [], invoices: [] });
  assert.ok(f.resultOre < 0);
  const negative = app.page.locator('.zb-dash__forecast .zb-dash__value--negative');
  assert.equal(await negative.count(), 1);
  assert.equal(text(await negative.innerText()), kr(f.resultOre));
  const same = await app.page.evaluate(() => {
    const style = (el) => { const c = getComputedStyle(el); return [c.color, c.backgroundColor]; };
    const probe = document.createElement('p'); // som Fritt att använda när det är negativt
    probe.className = 'zb-dash__value zb-dash__value--negative';
    document.body.append(probe);
    const expected = style(probe);
    probe.remove();
    return [style(document.querySelector('.zb-dash__forecast .zb-dash__value--negative')), expected];
  });
  assert.deepEqual(same[0], same[1]);
  assert.deepEqual(app.errors, []);
});


// ---- Uppdrag (Drive: fliken Uppdrag) ----

const assignmentsDone = (page, state = 'ok') => page.locator(`.zb-dash[data-state="ready"] .zb-dash__assignments[data-assignments="${state}"]`).waitFor();
const assignmentsText = async (page) => text(await page.locator('.zb-dash__assignments').innerText());
const ASSIGNMENT_ROWS = [
  ASSIGNMENTS_HEADER,
  ['Nytt Bolag AB', '', '2027-02-01', '', '', '', ''],
  ['Exempelbolaget AB', 'Rådgivning', '', '', '', '', ''],
  ['Okänd AB', '', serial('2026-01-01'), '2027-06-30', '', 'javascript:alert(1)', ''],
  ['Kund AB', 'Utveckling', '2026-11-01', serial('2026-12-20'), '', 'https://example.com/avtal', 'Påhittad anteckning'],
  ['Gammal AB', 'Klart', '2026-01-01', '2026-06-30', '', '', ''],
];

test('Uppdrag: efter Kommande datum, rätt ordning och texter, varning, timmar och avslutade', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ uppdrag: ASSIGNMENT_ROWS }) });
  await assignmentsDone(app.page);
  const order = await app.page.locator('.zb-dash > section, .zb-dash > h1').evaluateAll((els) => els.map((e) => e.className));
  const iCal = order.findIndex((c) => c.includes('zb-dash__calendar'));
  assert.ok(iCal >= 0 && order[iCal + 1].includes('zb-dash__assignments'), order.join('|'));
  const items = app.page.locator('.zb-dash__assignments li.zb-dash__assignment');
  assert.equal(await items.count(), 4);
  const kund = text(await items.nth(0).innerText());
  assert.ok(kund.startsWith('Kund AB · Utveckling slutar 2026-12-20, om 17 dagar Avtal'), kund);
  assert.ok(kund.includes('Dags att förlänga eller hitta nästa uppdrag.'), kund);
  assert.ok(kund.includes(`${text(formatHours(1110))} sedan 2026-11-01`), kund);
  assert.ok(kund.endsWith('Påhittad anteckning'), kund);
  assert.equal(await items.nth(0).locator('.zb-dash__date--soon').count(), 1);
  const okand = text(await items.nth(1).innerText());
  assert.ok(okand.startsWith('Okänd AB slutar 2027-06-30, om 209 dagar'), okand);
  assert.ok(okand.includes('Ingen tid i appen på Okänd AB.'), okand);
  assert.ok(!okand.includes('Dags att förlänga'));
  const exempel = text(await items.nth(2).innerText());
  assert.ok(exempel.startsWith('Exempelbolaget AB · Rådgivning tills vidare'), exempel);
  assert.ok(exempel.endsWith(text(formatHours(540))), exempel);
  const nytt = text(await items.nth(3).innerText());
  assert.equal(nytt, 'Nytt Bolag AB börjar 2027-02-01');
  assert.equal(await app.page.locator('.zb-dash__assignments .zb-dash__date--soon').count(), 1);
  const body = await assignmentsText(app.page);
  assert.ok(body.startsWith('Uppdrag'), body);
  assert.ok(body.includes('1 avslutat uppdrag visas inte.'), body);
  assert.ok(!body.includes('Gammal AB'));
  assert.deepEqual(app.errors, []);
});

test('Uppdrag: Avtal är en länk i ny flik bara för https', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ uppdrag: ASSIGNMENT_ROWS }) });
  await assignmentsDone(app.page);
  const links = app.page.locator('.zb-dash__assignments a');
  assert.equal(await links.count(), 1);
  assert.equal(text(await links.first().innerText()), 'Avtal');
  assert.equal(await links.first().getAttribute('href'), 'https://example.com/avtal');
  assert.equal(await links.first().getAttribute('target'), '_blank');
  assert.match(await links.first().getAttribute('rel'), /noopener/);
  assert.deepEqual(app.errors, []);
});

test('Uppdrag: saknad flik, tom flik och radfel', async (t) => {
  const missing = await open(t, { drive: 'connected', sheets: moneySheets({ uppdrag: null }) });
  await assignmentsDone(missing.page, 'missing_tab');
  assert.ok((await assignmentsText(missing.page)).includes('Skapa fliken Uppdrag i kalkylarket med rubrikerna Kund och Slut.'));
  const empty = await open(t, { drive: 'connected', sheets: moneySheets({ uppdrag: [ASSIGNMENTS_HEADER] }) });
  await assignmentsDone(empty.page);
  assert.ok((await assignmentsText(empty.page)).includes('Inga pågående uppdrag. Skriv in dina uppdrag i fliken Uppdrag.'));
  const bad = await open(t, { drive: 'connected', sheets: moneySheets({ uppdrag: [ASSIGNMENTS_HEADER, ['', 'Något', '', '', '', '', ''], ['Kund AB', '', '', '', '', '', '']] }) });
  await assignmentsDone(bad.page);
  const body = await assignmentsText(bad.page);
  assert.ok(body.includes('Rad 2 i fliken Uppdrag: Kund saknas.'), body);
  assert.equal(await bad.page.locator('.zb-dash__assignments li.zb-dash__assignment').count(), 1);
  for (const app of [missing, empty, bad]) assert.deepEqual(app.errors, []);
});

test('Uppdrag: utan anslutet Drive finns ingen ruta', async (t) => {
  const off = await open(t, { drive: 'disconnected', sheets: moneySheets({ uppdrag: ASSIGNMENT_ROWS }) });
  await costsReady(off.page, 'not_connected');
  assert.equal(await off.page.locator('.zb-dash__assignments:not([hidden])').count(), 0);
  assert.equal(await off.page.getByText('Uppdrag', { exact: true }).count(), 0);
});

test('Uppdrag: visar Läser uppdrag från Drive… medan fliken läses', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const base = moneySheets({ uppdrag: ASSIGNMENT_ROWS });
  const app = await open(t, {
    drive: 'connected',
    sheets: async (req) => {
      if (decodeURIComponent(req.url).includes("'Uppdrag'")) await gate;
      return base(req);
    },
  });
  const { page } = app;
  const status = page.locator('.zb-dash__assignments:not([hidden])').getByRole('status').filter({ hasText: 'Läser uppdrag från Drive…' });
  await status.waitFor();
  assert.equal(await page.locator('.zb-dash__assignments').getAttribute('data-assignments'), 'loading');
  assert.ok(text(await page.locator('.zb-dash__assignments').innerText()).startsWith('Uppdrag'));
  release();
  await assignmentsDone(page);
  assert.equal(await page.getByText('Läser uppdrag från Drive…').count(), 0);
  assert.deepEqual(app.errors, []);
});


// ---- Att göra, diagrammen och räkenskapsåret ----

const todoItems = async (page) => (await page.locator('.zb-dash__todo li').allInnerTexts()).map(text);

test('Att göra: förfallet, nära datum, avslutade månader och uppdrag i ordning, överst på sidan', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: moneySheets({ kalender: CALENDAR_ROWS, uppdrag: ASSIGNMENT_ROWS }) });
  const { page } = app;
  await calendarDone(page);
  await assignmentsDone(page);
  assert.deepEqual(await todoItems(page), [
    '1 förfallen faktura 6 000,00 kr inkl. moms',
    'Betala skatt 2026-11-20, 13 dagar sedan',
    'Ring Kund AB 2026-12-03, idag',
    'Fakturera Kund AB för november 2026 3 h, 4 000,00 kr exkl. moms',
    'Förläng eller ersätt uppdraget Kund AB · Utveckling slutar 2026-12-20, om 17 dagar',
  ]);
  const todo = page.locator('.zb-dash__todo');
  assert.equal(await page.locator('.zb-dash > h1 + .zb-dash__todo + .zb-dash__cards').count(), 1);
  assert.deepEqual(await todo.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href'))),
    ['#/fakturor?status=unpaid', '#/fakturor/ny?kund=1&m=2026-11']);
  assert.doesNotMatch(text(await todo.innerText()), /inte med just nu/);
  assert.deepEqual(app.errors, []);
});

test('Att göra: utan Drive står det att datum och uppdrag saknas, även när listan är tom', async (t) => {
  const app = await open(t, { drive: 'disconnected', entries: [], invoices: [] });
  await costsReady(app.page, 'not_connected');
  await app.page.locator('.zb-dash__todo', { hasText: 'Datum och uppdrag från Drive är inte med just nu.' }).waitFor();
  assert.equal(text(await app.page.locator('.zb-dash__todo').innerText()),
    'Att göra Inget att göra just nu. Datum och uppdrag från Drive är inte med just nu.');
  assert.deepEqual(app.errors, []);
});

test('översikt: en anslutning som gått ut säger vilka avsnitt som saknas', async (t) => {
  const app = await open(t, { drive: 'connected', sheets: () => ({ status: 401, json: {} }) });
  await costsReady(app.page, 'error');
  assert.match(text(await app.page.locator('.zb-dash__drive').first().innerText()), /visas inte: kostnader och resultat, Pengar i bolaget, .*Uppdrag\./);
  assert.deepEqual(app.errors, []);
});

test('översikt: diagrammen är hopfällda från början, får rätt bredd när de fälls ut och valet sparas', async (t) => {
  const app = await open(t, { charts: 'closed' });
  const { page } = app;
  await ready(page);
  const weekly = page.locator('figure[aria-label="Timmar per vecka"]');
  assert.equal(await weekly.isVisible(), false);
  await page.locator('.zb-dash__charts summary').click();
  await weekly.waitFor();
  await page.waitForFunction(() => {
    const svg = document.querySelector('figure[aria-label="Timmar per vecka"] svg');
    return Math.abs(Number(svg.getAttribute('viewBox').split(' ')[2]) - svg.getBoundingClientRect().width) <= 1;
  });
  await page.waitForFunction(() => localStorage.getItem('zb.charts') === 'open');
  await page.reload();
  await ready(page);
  assert.equal(await weekly.isVisible(), true);
  assert.deepEqual(app.errors, []);
});

test('räkenskapsåret: efter årsskiftet räknas förra årets månader med, och länkarna visar samma summor', async (t) => {
  const mal = [GOALS_HEADER, [2027, 1000000, 40, '', 1000, '']];
  const app = await open(t, { drive: 'connected', now: '2027-01-15T10:00:00Z', fiscal: ['2026-11-10', '2027-02-28'], sheets: moneySheets({ mal }) });
  const { page } = app;
  await forecastDone(page);
  await moneyDone(page);
  const label = '2026-11-10 – 2027-02-28';
  // Samma fakturor och kostnader som 2026, plus förra årets kostnad på 800 kr: allt äldre hör till det första året.
  assert.equal(await cardText(page, 'Kostnader räkenskapsåret'), `KOSTNADER RÄKENSKAPSÅRET 2 400,00 kr ${label} exkl. moms 1 rad behöver rättas`);
  assert.match(await cardText(page, 'Resultat räkenskapsåret'), /7 600,00 kr .* Intäkter 10 000,00 kr · Kostnader 2 400,00 kr$/);
  const forecast = await forecastText(page);
  assert.ok(forecast.startsWith(`Prognos och mål ${label} Intäkter räkenskapsåret, prognos`), forecast);
  assert.ok(forecast.includes('Debiterad preliminärskatt för 3 månader 3 000,00 kr.'), forecast);
  assert.ok((await moneyText(page)).includes(`Bolagsskatt ${label}, uppskattad`));
  const chart = page.getByRole('figure', { name: 'Intäkter och kostnader per månad, räkenskapsåret' });
  const rows = await cells(chart.locator('table tbody tr'));
  assert.deepEqual([rows[0][0], rows.at(-1)[0]], ['December 2025', 'Januari 2027']);

  await card(page, 'Resultat räkenskapsåret').getByRole('link', { name: /Intäkter/ }).click();
  await page.locator('.zb-invoices[data-state="ready"]').waitFor();
  assert.equal(text(await page.locator('.zb-invoices__revenueline').innerText()), 'Intäkt exkl. moms till och med 2027-02-28: 10 000,00 kr');
  await page.goBack();
  await costsReady(page);
  await card(page, 'Kostnader räkenskapsåret').locator('.zb-dash__cardlink').click();
  await page.locator('.zb-exp__body[data-state="ok"]').waitFor();
  assert.equal(ore(await page.locator('.zb-exp__sum', { hasText: 'Exkl. moms' }).locator('.zb-dash__value').innerText()), 240000);
  assert.equal(await page.getByLabel('År').locator('option:checked').innerText(), 'Till och med 2027-02-28');
  await page.getByLabel('Månad').selectOption('02');
  await page.waitForFunction(() => location.hash === '#/kostnader?m=2027-02');
  assert.deepEqual(app.errors, []);
});
