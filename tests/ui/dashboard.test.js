import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';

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
  id, customer_id, customer_name: CUSTOMERS.find((c) => c.id === customer_id).name, status, total_ore, number: status === 'draft' ? null : id,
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

async function open(t, { hash = '#/', ...options } = {}) {
  const fake = fakeDb(options);
  const app = await openApp({ hash, now: NOW, routes: fake.routes });
  t.after(app.close);
  return { ...app, db: fake.db };
}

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
    ['Att fakturera', 'Timmar per vecka', 'Timmar per månad i år', 'Per kund']);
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
  const app = await openApp({ hash: '#/', now: '2026-05-31T22:30:00Z', routes: fake.routes });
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
  assert.deepEqual(await nav.locator('.zb-nav__link').allTextContents(), ['Översikt', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Kunder', 'Inställningar']);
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
