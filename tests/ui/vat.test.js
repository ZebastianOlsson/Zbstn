import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';
import { driveTree, FAKE_GOOGLE_TOKEN } from './google.js';

// Måndag 2026-12-07. Allt här är påhittat: arket, mappen och fakturorna finns inte.
const NOW = '2026-12-07T10:00:00Z';
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const FOLDER_ID = 'FoL_456-uvwFoL_456-uvw';
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning', 'Utländskt köp'];
const kr = (text) => text; // allt jämförs efter clean(), som gör NBSP i tusentalen till vanliga blanksteg
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
const line = (date, supplier, amount, rate, foreign = '') => [serial(date), supplier, amount, rate, '', 'Programvara', '', '', foreign];

const invoice = (id, status, date, ex, vat) => ({ id, status, invoice_date: date, amount_ex_vat_ore: ex, vat_ore: vat });
// 2026: 05 = 10 000 + 4 000 − 1 000 = 13 000 kr, 10 = 2 500 + 1 000 − 250 = 3 250 kr. Utkastet och förra årets räknas inte.
const INVOICES = [
  invoice(1, 'issued', '2026-03-10', 1000000, 250000),
  invoice(2, 'paid', '2026-06-15', 400000, 100000),
  invoice(3, 'issued', '2026-06-20', -100000, -25000), // kreditering
  invoice(4, 'draft', '2026-07-01', 999900, 1),
  invoice(5, 'paid', '2025-12-20', 200000, 50000),
];
// Svensk kostnad med 250 kr moms, EU-köp 400 kr (moms 100 kr), köp utanför EU 200 kr (moms 50 kr), två felrader.
// 21 = 400, 22 = 200, 30 = 150, 48 = 250 + 150 = 400 och 49 = 3 250 + 150 − 400 = 3 000 kr.
const COSTS = [
  HEADER,
  line('2026-05-10', 'Leverantör AB', 1250, 25),
  line('2026-08-02', 'Programvara Inc', 400, 25, 'EU'),
  line('2026-09-02', 'Programvara Inc', 200, 25, ' utanför eu '),
  line('2026-10-01', 'Felbutiken', 300, 'abc'),
  line('2026-10-05', 'Programvara Inc', 100, 25, 'USA'),
  line('2025-04-01', 'Leverantör AB', 1000, 25),
];

async function open(t, {
  hash = '#/moms', invoices = INVOICES, values = COSTS, connected = true, configured = true, sheets, width, fiscal = null,
} = {}) {
  const app = await openApp({
    hash, now: NOW,
    google: { sheets: sheets ?? (() => ({ json: { values } })), drive: driveTree({ [FOLDER_ID]: [] }) },
    routes: [
      { path: /^\/rest\/v1\/invoice_list\?/, reply: (req) => ({ json: /offset=[1-9]/.test(req.path) ? [] : invoices }) },
      {
        path: /^\/rest\/v1\/company_settings\?select=google_sheet_id,receipts_folder_id$/,
        reply: () => ({ json: [configured ? { google_sheet_id: SHEET_ID, receipts_folder_id: FOLDER_ID } : {}] }),
      },
      {
        path: /^\/rest\/v1\/company_settings\?select=first_fiscal_year_start,first_fiscal_year_end$/,
        reply: () => ({ json: fiscal ? [{ first_fiscal_year_start: fiscal[0], first_fiscal_year_end: fiscal[1] }] : [] }),
      },
    ],
  });
  t.after(app.close);
  if (width) await app.page.setViewportSize({ width, height: 844 });
  if (connected) {
    // Token läggs in av ett startskript och inte av evaluate följt av omladdning, som gav flaskiga tester.
    await app.page.context().addInitScript(([token, expiresAt]) => {
      if (sessionStorage.getItem('zb.seeded')) return;
      sessionStorage.setItem('zb.seeded', '1');
      sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt }));
    }, [FAKE_GOOGLE_TOKEN, new Date(NOW).getTime() + 3600_000]);
    await app.page.reload();
  }
  await app.page.getByRole('heading', { name: 'Moms', level: 1 }).waitFor();
  return app;
}

const settled = (page) => page.locator('.zb-vat[data-costs]:not([data-costs="loading"])').waitFor();
const box = (page, n) => page.locator(`tr[data-box="${n}"]`);
const clean = (s) => s.replace(/\s+/g, ' ').trim();
const boxText = async (page, n) => clean(await box(page, n).innerText());
const boxNumbers = (page) => page.locator('tr[data-box]').evaluateAll((rows) => rows.map((r) => r.dataset.box));
const href = (page, n) => box(page, n).locator('a').getAttribute('href');

test('moms: ansluten visar alla rutor med rätt belopp och länkar', async (t) => {
  const { page, errors } = await open(t);
  await settled(page);
  assert.deepEqual(await boxNumbers(page), ['05', '10', '21', '22', '30', '48', '49']);
  assert.equal(await boxText(page, '05'), kr('Ruta 05 Momspliktig försäljning 13 000,00 kr'));
  assert.equal(await boxText(page, '10'), kr('Ruta 10 Utgående moms 25 % 3 250,00 kr'));
  assert.equal(await boxText(page, '21'), kr('Ruta 21 Tjänster köpta från annat EU-land 400,00 kr'));
  assert.equal(await boxText(page, '22'), kr('Ruta 22 Tjänster köpta från land utanför EU 200,00 kr'));
  assert.equal(await boxText(page, '30'), kr('Ruta 30 Utgående moms på tjänsteköp från utlandet 150,00 kr'));
  assert.equal(await boxText(page, '48'), kr('Ruta 48 Ingående moms att dra av 400,00 kr'));
  assert.equal(await boxText(page, '49'), kr('Ruta 49 Moms att betala 3 000,00 kr'));
  for (const n of ['05', '10']) assert.equal(await href(page, n), '#/fakturor?fakturaar=2026');
  for (const n of ['21', '22', '30', '48']) assert.equal(await href(page, n), '#/kostnader?ar=2026');
  assert.equal(await box(page, '49').locator('a').count(), 0);
  assert.deepEqual(errors, []);
});

test('moms: felrader räknas inte och länkar till Att rätta, och den länken fungerar på Kostnader', async (t) => {
  const { page } = await open(t);
  await settled(page);
  const link = page.getByRole('link', { name: '2 kostnadsrader räknas inte – se Att rätta' });
  assert.equal(await link.getAttribute('href'), '#/kostnader?ar=2026&visa=att-ratta');
  await link.click();
  await page.getByRole('heading', { name: 'Att rätta' }).waitFor();
  assert.match(await page.locator('.zb-exp__fixlist').innerText(), /Felbutiken/);
  assert.equal(await page.locator('select[name="ar"]').inputValue(), '2026');
});

test('moms: månadstabellen och texten om redovisningskonsulten längst ned', async (t) => {
  const { page } = await open(t);
  await settled(page);
  const rows = await page.locator('table.zb-vat__months tbody tr').evaluateAll((trs) => trs.map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
  assert.deepEqual(await page.locator('table.zb-vat__months thead th').allTextContents(), ['Månad', 'Utgående moms', 'Ingående moms', 'Netto']);
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[0], ['Januari', kr('0,00 kr'), kr('0,00 kr'), kr('0,00 kr')]);
  assert.deepEqual(rows[5], ['Juni', kr('750,00 kr'), kr('0,00 kr'), kr('750,00 kr')]); // krediteringen ligger i sin månad
  assert.deepEqual(rows[7], ['Augusti', kr('100,00 kr'), kr('100,00 kr'), kr('0,00 kr')]);
  const footer = page.locator('.zb-vat__footer');
  assert.equal(await footer.innerText(), 'Underlag – stäm av med din redovisningskonsult innan du lämnar momsdeklarationen.');
  assert.equal(await page.locator('.zb-vat__footer').evaluate((el) => !el.nextElementSibling), true, 'texten står sist');
});

test('moms: negativ ruta 49 heter Moms att få tillbaka och visas utan minustecken', async (t) => {
  const { page } = await open(t, { values: [HEADER, line('2026-02-01', 'Leverantör AB', 25000, 25)] });
  await settled(page);
  assert.equal(await boxText(page, '49'), kr('Ruta 49 Moms att få tillbaka 1 750,00 kr')); // 3 250 − 5 000
  assert.deepEqual(await boxNumbers(page), ['05', '10', '48', '49']); // 21, 22 och 30 är 0 och visas inte
  assert.equal(await page.getByText('kostnadsrader räknas inte').count(), 0);
});

test('moms: ett år utan någonting visar nollor och inget fel', async (t) => {
  const { page, errors } = await open(t, { hash: '#/moms?ar=2024' });
  await settled(page);
  assert.deepEqual(await boxNumbers(page), ['05', '10', '48', '49']);
  assert.equal(await boxText(page, '05'), kr('Ruta 05 Momspliktig försäljning 0,00 kr'));
  assert.equal(await boxText(page, '49'), kr('Ruta 49 Moms att betala 0,00 kr'));
  assert.deepEqual(errors, []);
});

test('moms: inte ansluten visar bara 05 och 10 och Anslut Drive, och efter anslutning resten', async (t) => {
  const { page } = await open(t, { connected: false });
  await page.getByText('Anslut Drive för att räkna in kostnaderna i momsen.').waitFor();
  assert.deepEqual(await boxNumbers(page), ['05', '10']);
  assert.equal(await page.locator('table.zb-vat__months').count(), 0);
  const body = await page.locator('main').innerText();
  assert.doesNotMatch(body, /Ruta 4[89]|Moms att betala|Moms att få tillbaka/);
  assert.equal(await page.locator('.zb-vat__footer').count(), 1);
  assert.doesNotMatch(await page.locator('main').innerText(), /null|undefined/);
  await page.getByRole('button', { name: 'Anslut Drive' }).click();
  await box(page, '49').waitFor();
  assert.equal(await boxText(page, '49'), kr('Ruta 49 Moms att betala 3 000,00 kr'));
});

test('moms: inte inställt visar bara 05 och 10 och en länk till Inställningar', async (t) => {
  const { page } = await open(t, { connected: false, configured: false });
  await page.getByRole('link', { name: 'Inställningar', exact: true }).first().waitFor();
  await settled(page);
  assert.deepEqual(await boxNumbers(page), ['05', '10']);
  assert.doesNotMatch(await page.locator('main').innerText(), /Ruta 4[89]|Moms att/);
});

test('moms: 401 vid läsning visar inga Drive-rutor, och inte heller efter ett misslyckat Läs om', async (t) => {
  let expired = false;
  const { page } = await open(t, { sheets: () => (expired ? { status: 401, json: { error: { message: 'x' } } } : { json: { values: COSTS } }) });
  await settled(page);
  await box(page, '49').waitFor();
  expired = true;
  await page.getByRole('button', { name: 'Läs om från Drive' }).click();
  await page.getByText('Anslut Drive igen.').waitFor();
  assert.deepEqual(await boxNumbers(page), ['05', '10']);
  assert.equal(await page.locator('table.zb-vat__months').count(), 0);
  assert.doesNotMatch(await page.locator('main').innerText(), /Ruta 4[89]|Moms att/);
});

test('moms: årsväljaren, ar=2025 visar 2025 och ett ogiltigt år blir innevarande år', async (t) => {
  const app = await open(t, { hash: '#/moms?ar=2025' });
  const { page } = app;
  await settled(page);
  assert.equal(await boxText(page, '05'), kr('Ruta 05 Momspliktig försäljning 2 000,00 kr'));
  assert.equal(await boxText(page, '48'), kr('Ruta 48 Ingående moms att dra av 200,00 kr'));
  assert.equal(await href(page, '05'), '#/fakturor?fakturaar=2025');
  assert.deepEqual(await page.locator('select[name="ar"] option').allInnerTexts(), ['2026', '2025']);
  await page.locator('select[name="ar"]').selectOption('2026');
  await page.waitForFunction(() => location.hash === '#/moms?ar=2026');
  await settled(page);
  assert.equal(await boxText(page, '05'), kr('Ruta 05 Momspliktig försäljning 13 000,00 kr'));
  await page.goto(page.url().split('#')[0] + '#/moms?ar=abc');
  await page.locator('select[name="ar"]').waitFor();
  assert.equal(await page.locator('select[name="ar"]').inputValue(), '2026');
  assert.deepEqual(app.errors, []);
});

test('moms: menyvalet ligger efter Kostnader på datorn och under Mer på mobil', async (t) => {
  const { page } = await open(t);
  const nav = page.getByRole('navigation');
  const names = await nav.getByRole('link').allInnerTexts();
  assert.equal(names[names.indexOf('Moms') - 1], 'Kostnader');
  assert.equal(await nav.getByRole('link', { name: 'Moms', exact: true }).getAttribute('aria-current'), 'page');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#zb-nav-more li').first().waitFor({ state: 'attached' });
  assert.equal(await nav.getByRole('link', { name: 'Moms', exact: true }).isVisible(), false);
  await nav.getByRole('button', { name: 'Mer' }).click();
  assert.equal(await nav.getByRole('link', { name: 'Moms', exact: true }).isVisible(), true);
});

test('moms: en kostnadsrad utan giltigt datum räknas i raden om rader som inte räknas, och syns under Att rätta', async (t) => {
  const { page } = await open(t, { values: [HEADER, line('2026-05-10', 'Leverantör AB', 1250, 25), line('2026-13-05', 'Datumfelet', 100, 25)] });
  await settled(page);
  const link = page.getByRole('link', { name: '1 kostnadsrad räknas inte – se Att rätta' });
  await link.waitFor();
  await link.click();
  await page.getByRole('heading', { name: 'Att rätta' }).waitFor();
  assert.match(await page.locator('.zb-exp__fixlist').innerText(), /Datumfelet/);
});

test('moms: när fakturorna inte går att hämta finns Försök igen, och den läser på nytt', async (t) => {
  let down = true;
  const app = await openApp({
    hash: '#/moms', now: NOW,
    routes: [{ path: /^\/rest\/v1\/invoice_list\?/, reply: (req) => (down ? { status: 500, json: { message: 'x' } } : { json: /offset=[1-9]/.test(req.path) ? [] : INVOICES }) }],
  });
  t.after(app.close);
  const { page } = app;
  await page.getByRole('button', { name: 'Försök igen' }).waitFor();
  assert.deepEqual(await boxNumbers(page), []);
  down = false;
  await page.getByRole('button', { name: 'Försök igen' }).click();
  await box(page, '05').waitFor();
  assert.equal(await boxText(page, '05'), 'Ruta 05 Momspliktig försäljning 13 000,00 kr');
});

test('moms: med räkenskapsår gäller rutorna, länkarna och årsvalet räkenskapsåret', async (t) => {
  const { page, errors } = await open(t, { fiscal: ['2026-06-16', '2026-11-30'] });
  await settled(page);
  // Idag är 2026-12-07: det andra räkenskapsåret, utan fakturor och kostnader.
  assert.equal(await page.getByRole('heading', { name: 'Momsdeklaration 2026-12-01 – 2027-11-30' }).count(), 1);
  assert.equal(await href(page, '05'), '#/fakturor?fakturafran=2026-12-01&fakturatill=2027-11-30');
  assert.deepEqual(await page.getByLabel('År').locator('option').allInnerTexts(), ['2026-12-01 – 2027-11-30', '2026-06-16 – 2026-11-30']);
  await page.getByLabel('År').selectOption('2026');
  await page.getByRole('heading', { name: 'Momsdeklaration 2026-06-16 – 2026-11-30' }).waitFor();
  await settled(page);
  // Alla äldre fakturor hör till det första året: 13 000 kr och 2025 års 2 000 kr.
  assert.equal(await boxText(page, '05'), 'Ruta 05 Momspliktig försäljning 15 000,00 kr');
  assert.equal(await href(page, '48'), '#/kostnader?till=2026-11-30');
  assert.equal(clean(await page.locator('.zb-vat__months tbody th').first().innerText()), 'April 2025');
  assert.deepEqual(errors, []);
});
