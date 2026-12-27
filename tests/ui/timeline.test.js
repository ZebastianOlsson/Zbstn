import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';
import { FAKE_GOOGLE_TOKEN } from './google.js';

// Torsdag 2026-12-03. Allt är påhittat.
const NOW = '2026-12-03T10:00:00Z';
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const task = (id, due_date, title, extra = {}) => ({ id, due_date, title, category: 'tax', note: '', link: null, done_on: null, auto_key: null, ...extra });
const TASKS = [
  task(1, '2026-12-01', 'Betala skatt'),
  task(2, '2026-12-10', 'Deklarera moms', { note: 'Påhittad anteckning', link: 'https://example.com/moms' }),
  task(3, '2026-11-12', 'Klar sak', { done_on: '2026-11-12' }),
  task(4, '2026-05-12', 'Gammal sak', { done_on: '2026-05-12', category: 'company' }),
  task(5, null, 'Fråga om datum'),
];
const INVOICE = { id: 7, number: 7, customer_id: 1, customer_name: 'Kund AB', status: 'issued', is_credit_note: false, is_credited: false, original_paid: false,
  invoice_date: '2026-11-20', due_date: '2026-12-20', paid_date: null, refunded_date: null, period_to: '2026-10-31', total_ore: 100, amount_ex_vat_ore: 80, vat_ore: 20 };
const ENTRY = { id: 1, date: '2026-12-01', minutes: 60, project_id: 10, invoice_id: null, invoices: null,
  projects: { customer_id: 1, hourly_rate_ore: null, customers: { name: 'Kund AB', hourly_rate_ore: 100000 } } };

async function open(t, { hash = '#/tidslinje', tasks = TASKS, installed = true, fail = false, calendar = null, width } = {}) {
  const db = { rows: tasks.map((r) => ({ ...r })), fail, next: 100 };
  const idOf = (path) => Number(/id=eq\.(\d+)/.exec(path)[1]);
  const guard = (fn) => (req) => (db.fail ? { status: 500, json: {} } : fn(req));
  const table = /^\/rest\/v1\/company_tasks/;
  const app = await openApp({
    hash, now: NOW,
    google: { sheets: () => ({ json: { values: calendar ?? [] } }) },
    routes: [
      { path: table, reply: () => (installed ? { json: db.rows } : { status: 404, json: { code: 'PGRST205', message: 'saknas' } }) },
      { method: 'POST', path: table, reply: guard((req) => {
        const added = req.body.map((r) => ({ ...task(db.next++, null, ''), ...r }));
        db.rows.push(...added);
        return { status: 201, json: added };
      }) },
      { method: 'PATCH', path: table, reply: guard((req) => {
        const row = db.rows.find((r) => r.id === idOf(req.path));
        return { json: row ? [Object.assign(row, req.body)] : [] };
      }) },
      { method: 'DELETE', path: table, reply: guard((req) => {
        db.rows = db.rows.filter((r) => r.id !== idOf(req.path));
        return { json: [] };
      }) },
      { path: /^\/rest\/v1\/time_entries\?/, reply: () => ({ json: [ENTRY] }) },
      { path: /^\/rest\/v1\/invoice_list\?/, reply: () => ({ json: [INVOICE] }) },
      { path: /^\/rest\/v1\/company_settings\?select=google_sheet_id,receipts_folder_id$/, reply: () => ({ json: [{ google_sheet_id: SHEET_ID }] }) },
      { path: /^\/rest\/v1\/company_settings\?select=first_fiscal_year_start,first_fiscal_year_end$/,
        reply: () => ({ json: [{ first_fiscal_year_start: '2026-11-10', first_fiscal_year_end: '2027-02-28' }] }) },
    ],
  });
  t.after(app.close);
  if (width) await app.page.setViewportSize({ width, height: 844 });
  if (calendar) {
    await app.page.context().addInitScript(([token, expiresAt]) => sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt })),
      [FAKE_GOOGLE_TOKEN, Date.parse(NOW) + 3_000_000]);
    await app.page.reload();
  }
  if (hash === '#/tidslinje') await app.page.locator('.zb-tl[data-state="ready"]').waitFor();
  return { ...app, db };
}
const row = (page, title) => page.locator('.zb-tl__row', { hasText: title });
const mark = (page, title) => page.getByRole('checkbox', { name: `Klar: ${title}` });
const warning = (page) => page.locator('.zb-tl__warning');

test('visar uppgifter, fakturering och räkenskapsår i ordning och varnar för det försenade', async (t) => {
  const { page, errors } = await open(t);
  assert.match(await warning(page).innerText(), /^1 uppgift är försenad\s+Betala skatt 2026-12-01$/);
  assert.equal(await page.locator('.zb-tl__row--late').count(), 1);
  assert.match(await row(page, 'Betala skatt').innerText(), /försenad, 2 dagar sedan/);
  const titles = await page.locator('.zb-tl__list > ul .zb-tl__title').allInnerTexts();
  assert.deepEqual(titles.slice(0, 6), ['Klar sak', 'Faktura 7 till Kund AB utfärdad', 'Betala skatt', 'Deklarera moms', 'Kund AB ska betala faktura 7',
    'Fakturera Kund AB för december 2026']);
  assert.equal(titles.at(-1), 'Fråga om datum');
  assert.match(await row(page, 'Årsstämma').first().innerText(), /2027-08-31/);
  assert.equal(await row(page, 'Fakturera Kund AB').getByRole('checkbox').count(), 0); // följer fakturan
  assert.equal(await row(page, 'Räkenskapsåret slutar').first().getByRole('checkbox').count(), 0);
  assert.equal(await page.locator('.zb-tl__dot--late').count(), 1);
  assert.ok(!(await row(page, 'Gammal sak').isVisible()));
  await page.getByText('Äldre, klara (1)').click();
  assert.ok(await row(page, 'Gammal sak').isVisible());
  assert.deepEqual(errors, []);
});

test('bockar av och ångrar, behåller fokus och visar fel', async (t) => {
  const { page, db } = await open(t);
  await mark(page, 'Betala skatt').click();
  await warning(page).waitFor({ state: 'detached' });
  assert.equal(db.rows[0].done_on, '2026-12-03');
  assert.equal(await mark(page, 'Betala skatt').getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Klar: Betala skatt');
  await page.keyboard.press('Space');
  await warning(page).waitFor();
  assert.equal(db.rows[0].done_on, null);

  await mark(page, 'Årsstämma, senast').click();
  await page.locator('[data-key="stamma:2027-02-28"].zb-tl__row--done').waitFor();
  assert.equal(db.rows.at(-1).auto_key, 'stamma:2027-02-28');
  await mark(page, 'Årsstämma, senast').click();
  await page.locator('[data-key="stamma:2027-02-28"].zb-tl__row--open').waitFor();
  assert.equal(db.rows.length, TASKS.length);

  db.fail = true;
  await mark(page, 'Betala skatt').click();
  await page.getByRole('alert').waitFor();
  assert.equal(await mark(page, 'Betala skatt').getAttribute('aria-checked'), 'false');
});

test('ny uppgift, upprepning, ändring och borttagning', async (t) => {
  const { page, db } = await open(t);
  await page.getByRole('button', { name: 'Ny uppgift' }).click();
  const dialog = page.locator('.zb-tl__dialog');
  await dialog.getByRole('button', { name: 'Spara' }).click();
  await dialog.getByText('Skriv vad som ska göras.').waitFor();
  await dialog.getByLabel('Vad').fill('Lämna kvitton');
  await dialog.getByLabel('Datum').fill('2027-01-31');
  await dialog.getByLabel('Spår').selectOption('company');
  await dialog.getByLabel('Upprepa varje månad').check();
  await dialog.getByRole('button', { name: 'Spara' }).click();
  await dialog.waitFor({ state: 'detached' });
  const added = db.rows.slice(TASKS.length);
  assert.equal(added.length, 12);
  assert.deepEqual([added[1].due_date, added[1].category], ['2027-02-28', 'company']);

  await page.getByRole('button', { name: 'Ändra Deklarera moms' }).click();
  assert.equal(await dialog.getByLabel('Länk').inputValue(), 'https://example.com/moms');
  await dialog.getByLabel('Vad').fill('Deklarera momsen');
  await dialog.getByRole('button', { name: 'Spara' }).click();
  await row(page, 'Deklarera momsen').waitFor();

  await page.getByRole('button', { name: 'Ändra Deklarera momsen' }).click();
  await dialog.getByRole('button', { name: 'Ta bort' }).click();
  await page.locator('.zb-dialog:not(.zb-tl__dialog)').getByRole('button', { name: 'Ta bort' }).click();
  await row(page, 'Deklarera momsen').waitFor({ state: 'detached' });
  assert.ok(!db.rows.some((r) => r.id === 2));
});

test('filtret visar ett spår, och en varning leder till raden ändå', async (t) => {
  const { page } = await open(t, { width: 390 });
  await page.getByRole('button', { name: 'Fakturering', exact: true }).click();
  assert.equal(await row(page, 'Betala skatt').count(), 0);
  assert.ok(await row(page, 'Faktura 7 till').isVisible());
  await warning(page).getByRole('button', { name: 'Betala skatt' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'task-1');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});

test('hämtar valda rader från Bolagskalender en gång', async (t) => {
  const { page, db } = await open(t, { calendar: [['Datum', 'Vad', 'Klar'], ['2026-12-10', 'Deklarera moms', ''], ['2027-01-18', 'Preliminärskatt', ''], ['2027-06-30', 'Fel rad', '']] });
  const button = page.getByRole('button', { name: 'Hämta från Bolagskalender' });
  await button.click();
  const card = page.locator('.zb-tl__importcard');
  await card.waitFor();
  assert.equal(await card.getByRole('checkbox').count(), 2);
  await card.getByLabel('Fel rad').uncheck();
  await card.getByRole('button', { name: 'Lägg till valda' }).click();
  await card.getByText('1 uppgift tillagd.').waitFor();
  assert.deepEqual(db.rows.slice(TASKS.length).map((r) => [r.title, r.category]), [['Preliminärskatt', 'tax']]);
});

test('före 07: tidslinjen visas men går inte att ändra', async (t) => {
  const { page } = await open(t, { installed: false });
  await page.getByText('Kör supabase/07_tidslinje.sql').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Ny uppgift' }).count(), 0);
  assert.equal(await page.getByRole('checkbox').count(), 0);
  assert.ok(await row(page, 'Årsstämma').first().isVisible());
});

test('Översikt: Att göra visar tidslinjens uppgifter i stället för Bolagskalender', async (t) => {
  const { page, google } = await open(t, { hash: '#/', calendar: [['Datum', 'Vad'], ['2026-12-05', 'Ur arket']] });
  await page.locator('.zb-dash[data-state="ready"]').waitFor();
  const todo = page.locator('.zb-dash__todo');
  assert.deepEqual(await todo.locator('[data-todo="date"] .zb-dash__todomain').allInnerTexts(), ['Betala skatt', 'Deklarera moms']);
  await page.locator('.zb-dash:not([data-costs="loading"])').waitFor();
  assert.ok(!google.requests.some((r) => decodeURIComponent(r.path).includes('Bolagskalender')));
  await todo.getByRole('link', { name: 'Visa tidslinjen' }).click();
  await page.locator('.zb-tl[data-state="ready"]').waitFor();
});
