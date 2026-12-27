import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openApp } from './harness.js';
import { FAKE_GOOGLE_TOKEN } from './google.js';

const NOW = '2026-12-03T10:00:00Z';
const NOW_ISO = '2026-12-03T10:00:00.000Z';
const OLD = '2026-11-02T10:00:00Z'; // 31 dagar före
const FRESH = '2026-11-20T10:00:00Z';
const REMINDER = 'Det är mer än 30 dagar sedan du laddade ned en säkerhetskopia.';

async function waitUntil(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (fn()) return;
  }
  throw new Error('Väntade förgäves');
}

const writes = (app) => app.requests.filter((r) => r.method !== 'GET');

/**
 * settings: raden i company_settings (eller null); extra: fler routes; upsert: svar på POST.
 * driveSelect: svar på kortet Google Drives egen läsning av id:na (standard: samma rad som settings).
 * google och googleClientId går vidare till openApp.
 */
async function open(t, {
  settings = null, extra = [], upsert, hash = '#/installningar', google, googleClientId, driveSelect, targetsSelect,
} = {}) {
  const app = await openApp({
    hash, now: NOW, google, googleClientId,
    routes: [
      driveSelect && { path: /^\/rest\/v1\/company_settings\?select=google_sheet_id,receipts_folder_id$/, reply: driveSelect },
      targetsSelect && { path: /^\/rest\/v1\/company_settings\?select=invoices_folder_id,/, reply: targetsSelect },
      { path: /^\/rest\/v1\/company_settings/, reply: () => ({ json: settings ? [settings] : [] }) },
      upsert && { method: 'POST', path: /^\/rest\/v1\/company_settings/, reply: upsert },
      ...extra,
    ].filter(Boolean),
  });
  t.after(app.close);
  return app;
}

async function openSettings(t, options) {
  const app = await open(t, options);
  await app.page.getByRole('heading', { name: 'Inställningar' }).waitFor();
  app.requests.length = 0;
  return app;
}

const rateForm = (page) => page.locator('form', { hasText: 'Timpris' });
const backupCard = (page) => page.getByRole('region', { name: 'Säkerhetskopia' });

test('standardtimpris sparas i öre och skickar bara den kolumnen', async (t) => {
  const app = await openSettings(t, { upsert: () => ({ status: 201, json: [{ default_hourly_rate_ore: 125000 }] }) });
  const { page } = app;
  const form = rateForm(page);
  assert.equal(await form.getByLabel('Standardtimpris (kr per timme)').inputValue(), '');
  await form.getByLabel('Standardtimpris (kr per timme)').fill('1 250');
  await form.getByRole('button', { name: 'Spara timpris' }).click();
  await page.getByText('Timpriset är sparat.').waitFor();
  const [post] = writes(app);
  assert.equal(post.method, 'POST');
  assert.match(post.path, /^\/rest\/v1\/company_settings/);
  assert.equal(post.headers.prefer, 'return=representation,resolution=merge-duplicates');
  assert.deepEqual(post.body, { default_hourly_rate_ore: 125000 });
  assert.deepEqual(app.errors, []);
});

test('sparat timpris förifylls', async (t) => {
  const app = await openSettings(t, { settings: { default_hourly_rate_ore: 125050, last_backup_at: FRESH } });
  assert.equal(await app.page.getByLabel('Standardtimpris (kr per timme)').inputValue(), '1 250,50');
});

test('ogiltigt timpris och noll skickar ingenting', async (t) => {
  const app = await openSettings(t);
  const { page } = app;
  for (const bad of ['abc', '0', '']) {
    await page.getByLabel('Standardtimpris (kr per timme)').fill(bad);
    await page.getByRole('button', { name: 'Spara timpris' }).click();
    await page.getByText('Skriv timpriset i kronor, t.ex. 1 000.').waitFor();
  }
  assert.deepEqual(writes(app), []);
});

test('misslyckat sparande behåller texten och visar felet', async (t) => {
  const app = await openSettings(t, { upsert: () => ({ status: 500, json: { message: 'x' } }) });
  const { page } = app;
  await page.getByLabel('Standardtimpris (kr per timme)').fill('900');
  await page.getByRole('button', { name: 'Spara timpris' }).click();
  await page.getByText('Något gick fel. Försök igen.').waitFor();
  assert.equal(await page.getByLabel('Standardtimpris (kr per timme)').inputValue(), '900');
  assert.equal(await page.getByRole('button', { name: 'Spara timpris' }).isEnabled(), true);
});

test('osparat timpris frågar innan sidan lämnas', async (t) => {
  const app = await openSettings(t, { settings: { default_hourly_rate_ore: 100000, last_backup_at: FRESH } });
  const { page } = app;
  await page.getByLabel('Standardtimpris (kr per timme)').fill('1 100');
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await page.getByRole('button', { name: 'Stanna' }).click();
  assert.equal(await page.getByLabel('Standardtimpris (kr per timme)').inputValue(), '1 100');
});

test('ingen fråga när timpriset är oförändrat', async (t) => {
  const app = await openSettings(t, { settings: { default_hourly_rate_ore: 100000, last_backup_at: FRESH },
    extra: [{ path: /^\/rest\/v1\/customers/, reply: () => ({ json: [] }) }] });
  await app.page.getByRole('link', { name: 'Kunder' }).click();
  await app.page.getByRole('heading', { name: 'Kunder' }).waitFor();
});

test('visar senaste kopian med lokalt datum, inte UTC-datum', async (t) => {
  // 23:30 UTC den 2 november är 3 november i Stockholm.
  const app = await openSettings(t, { settings: { default_hourly_rate_ore: null, last_backup_at: '2026-11-02T23:30:00Z' } });
  await backupCard(app.page).getByText('Senaste kopian: 2026-11-03').waitFor();
});

test('utan kopia visas Ingen kopia ännu.', async (t) => {
  const app = await openSettings(t);
  await backupCard(app.page).getByText('Ingen kopia ännu.').waitFor();
});

function tableRoutes({ timeEntries = [], fail } = {}) {
  const page1 = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
  return [
    { path: /^\/rest\/v1\/customers/, reply: () => ({ json: [{ id: 1, name: 'Kund AB' }] }) },
    { path: /^\/rest\/v1\/projects/, reply: () => ({ json: [{ id: 10, name: 'Löpande' }] }) },
    { path: /^\/rest\/v1\/import_batches/, reply: () => ({ json: [] }) },
    {
      path: /^\/rest\/v1\/time_entries/,
      reply: (req) => {
        if (fail) return { status: 500, json: { message: 'x' } };
        return { json: /offset=0/.test(req.path) ? page1 : timeEntries };
      },
    },
  ];
}

test('säkerhetskopian innehåller alla tabeller och alla sidor', async (t) => {
  const extra = tableRoutes({ timeEntries: [{ id: 1001 }, { id: 1002 }, { id: 1003 }] });
  const app = await openSettings(t, {
    settings: { default_hourly_rate_ore: 100000, last_backup_at: FRESH }, extra,
    upsert: () => ({ status: 201, json: [{}] }),
  });
  const { page } = app;
  const downloading = page.waitForEvent('download');
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'zbstn-sakerhetskopia-2026-12-03.json');
  const file = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(file.format, 'zbstn-backup');
  assert.equal(file.version, 1);
  assert.equal(file.created_at, NOW_ISO);
  assert.deepEqual(Object.keys(file.tables), ['company_settings', 'customers', 'projects', 'import_batches', 'time_entries',
    'invoices', 'invoice_lines', 'invoice_specification', 'invoice_drive_files', 'company_tasks']);
  assert.equal(file.tables.time_entries.length, 1003);
  assert.equal(file.tables.customers.length, 1);
  await backupCard(page).getByText('Senaste kopian: 2026-12-03').waitFor();
  const posts = writes(app);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].headers.prefer, 'return=representation,resolution=merge-duplicates');
  assert.deepEqual(posts[0].body, { last_backup_at: NOW_ISO });
  assert.deepEqual(app.errors, []);
});

test('säkerhetskopian kan laddas ned före 04 (invoice_drive_files saknas)', async (t) => {
  const extra = [
    { path: /^\/rest\/v1\/invoice_drive_files/, reply: () => ({ status: 404, json: { code: 'PGRST205', message: 'relation does not exist' } }) },
    ...tableRoutes(),
  ];
  const app = await openSettings(t, {
    settings: { default_hourly_rate_ore: 100000, last_backup_at: OLD }, extra,
    upsert: () => ({ status: 201, json: [{}] }),
  });
  const { page } = app;
  const downloading = page.waitForEvent('download');
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  const download = await downloading;
  const file = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal('invoice_drive_files' in file.tables, false);
  assert.equal(file.tables.customers.length, 1);
  await backupCard(page).getByText('Senaste kopian: 2026-12-03').waitFor();
  assert.deepEqual(writes(app).map((w) => w.body), [{ last_backup_at: NOW_ISO }]);
});

test('misslyckad hämtning laddar inte ned något och sparar inget datum', async (t) => {
  const app = await openSettings(t, {
    settings: { default_hourly_rate_ore: 100000, last_backup_at: FRESH }, extra: tableRoutes({ fail: true }),
    upsert: () => ({ status: 201, json: [{}] }),
  });
  const { page } = app;
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  await page.getByText('Något gick fel. Försök igen.').waitFor();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(downloaded, false);
  assert.deepEqual(writes(app), []);
  await backupCard(page).getByText('Senaste kopian: 2026-11-20').waitFor();
});

test('om datumet inte kan sparas sägs det att filen är nedladdad', async (t) => {
  const app = await openSettings(t, {
    settings: { default_hourly_rate_ore: 100000, last_backup_at: OLD }, extra: tableRoutes(),
    upsert: () => ({ status: 500, json: { message: 'x' } }),
  });
  const { page } = app;
  const downloading = page.waitForEvent('download');
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  await downloading;
  await page.getByText('Säkerhetskopian är nedladdad, men datumet kunde inte sparas: Något gick fel. Försök igen.').waitFor();
  await backupCard(page).getByText('Senaste kopian: 2026-11-02').waitFor();
  assert.equal(await page.getByText(REMINDER).isVisible(), true);
});

test('påminnelsen visas när kopian är gammal', async (t) => {
  const app = await open(t, { settings: { last_backup_at: OLD }, hash: '#/tid' });
  const bar = app.page.getByText(REMINDER);
  await bar.waitFor();
  await app.page.getByRole('link', { name: 'Gå till Inställningar' }).click();
  await app.page.getByRole('heading', { name: 'Inställningar' }).waitFor();
});

test('påminnelsen visas när kopia saknas men inte när den är färsk', async (t) => {
  const none = await open(t, { hash: '#/tid' });
  await none.page.getByText(REMINDER).waitFor();
  const fresh = await open(t, { settings: { last_backup_at: FRESH }, hash: '#/tid' });
  await fresh.page.getByRole('navigation').waitFor();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await fresh.page.getByText(REMINDER).isVisible(), false);
});

test('påminnelsen försvinner efter en lyckad säkerhetskopia utan omladdning', async (t) => {
  const app = await open(t, {
    settings: { last_backup_at: OLD }, extra: tableRoutes(), upsert: () => ({ status: 201, json: [{}] }),
  });
  const { page } = app;
  await page.getByText(REMINDER).waitFor();
  const downloading = page.waitForEvent('download');
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  await downloading;
  await backupCard(page).getByText('Senaste kopian: 2026-12-03').waitFor();
  assert.equal(await page.getByText(REMINDER).isVisible(), false);
});

test('fel när inställningarna läses stör inte appen och ger ingen påminnelse', async (t) => {
  const app = await openApp({
    hash: '#/tid', now: NOW,
    routes: [{ path: /^\/rest\/v1\/company_settings/, reply: () => ({ status: 500, json: { message: 'x' } }) }],
  });
  t.after(app.close);
  const logged = [];
  app.page.on('console', (m) => { if (m.type() === 'error') logged.push(m.text()); });
  await app.page.getByRole('navigation').waitFor();
  await waitUntil(() => logged.some((l) => l.includes('påminnelsen')));
  assert.equal(await app.page.getByText(REMINDER).isVisible(), false);
  assert.equal(await app.page.locator('#zb-main').count(), 1);
  assert.deepEqual(app.errors, []);
});

// ---- Bolaget, Betalning och nästa fakturanummer ----

const companyCard = (page) => page.getByRole('region', { name: 'Bolaget' });
const paymentCard = (page) => page.getByRole('region', { name: 'Betalning' });
const LOCKED_NOTE = 'Numret följer serien och kan inte ändras.';
const NUMBER_ERROR = 'Fakturanumret måste vara 1 eller högre.';
const LOCKED_ERROR = 'Nästa fakturanummer kan inte ändras efter att den första fakturan har utfärdats.';

const SAVED_COMPANY = {
  default_hourly_rate_ore: 100000, last_backup_at: FRESH,
  name: 'Exempelbolaget AB', org_number: '000000-0000', vat_number: 'SE000000000001',
  address: 'Exempelgatan 1\n123 45 Exempelstad', seat: 'Exempelstad', f_tax_approved: true,
  email: 'kund@example.com', phone: null,
  bank_name: 'Exempelbanken', clearing_number: '1234', account_number: '0000000', bankgiro: '000-0000',
  iban: null, bic: null, invoice_footer: 'Tack för uppdraget.', next_invoice_number: 8,
};

/** Svarar på upsert med det som skickades, som PostgREST gör. */
const echo = (req) => ({ status: 201, json: [req.body] });
const rpcRoute = (reply) => ({ method: 'POST', path: /^\/rest\/v1\/rpc\/set_next_invoice_number/, reply });
const invoicesRoute = (rows) => ({ path: /^\/rest\/v1\/invoices\?/, reply: () => ({ json: rows }) });

test('bolagsuppgifter sparas trimmade och tomma som null', async (t) => {
  const app = await openSettings(t, { upsert: echo });
  const { page } = app;
  const card = companyCard(page);
  await card.getByLabel('Bolagets namn').fill('  Exempelbolaget AB ');
  await card.getByLabel('Organisationsnummer').fill('000000-0000');
  await card.getByLabel('Momsregistreringsnummer').fill('   ');
  await card.getByLabel('Adress').fill('\n  Exempelgatan 1  \n 123 45 Exempelstad \n\n');
  await card.getByLabel('Säte').fill(' Exempelstad');
  await card.getByLabel('Godkänd för F-skatt').check();
  await card.getByRole('button', { name: 'Spara bolagsuppgifter' }).click();
  await card.getByText('Bolagsuppgifterna är sparade.').waitFor();
  const [post] = writes(app);
  assert.match(post.path, /^\/rest\/v1\/company_settings/);
  assert.equal(post.headers.prefer, 'return=representation,resolution=merge-duplicates');
  assert.deepEqual(post.body, {
    name: 'Exempelbolaget AB', org_number: '000000-0000', vat_number: null,
    address: 'Exempelgatan 1\n123 45 Exempelstad', seat: 'Exempelstad', f_tax_approved: true,
    email: null, phone: null,
  });
  // Fälten visar det som sparades.
  assert.equal(await card.getByLabel('Bolagets namn').inputValue(), 'Exempelbolaget AB');
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 1\n123 45 Exempelstad');
  assert.deepEqual(app.errors, []);
});

test('betalningsuppgifter skickar bara sina kolumner', async (t) => {
  const app = await openSettings(t, { upsert: echo });
  const { page } = app;
  const card = paymentCard(page);
  await card.getByLabel('Bank', { exact: true }).fill('Exempelbanken ');
  await card.getByLabel('Clearingnummer').fill(' 1234');
  await card.getByLabel('Kontonummer').fill('0000000');
  await card.getByLabel('Sidfotstext på fakturan').fill(' Tack för uppdraget. \r\n');
  await card.getByRole('button', { name: 'Spara betalningsuppgifter' }).click();
  await card.getByText('Betalningsuppgifterna är sparade.').waitFor();
  const [post] = writes(app);
  assert.deepEqual(post.body, {
    bank_name: 'Exempelbanken', clearing_number: '1234', account_number: '0000000',
    bankgiro: null, iban: null, bic: null, invoice_footer: 'Tack för uppdraget.',
  });
  assert.deepEqual(app.errors, []);
});

test('sparade bolags- och betalningsuppgifter förifylls', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY });
  const { page } = app;
  const company = companyCard(page);
  assert.equal(await company.getByLabel('Bolagets namn').inputValue(), 'Exempelbolaget AB');
  assert.equal(await company.getByLabel('Adress').inputValue(), 'Exempelgatan 1\n123 45 Exempelstad');
  assert.equal(await company.getByLabel('Godkänd för F-skatt').isChecked(), true);
  assert.equal(await company.getByLabel('E-post').inputValue(), 'kund@example.com');
  assert.equal(await company.getByLabel('Telefon').inputValue(), '');
  const payment = paymentCard(page);
  assert.equal(await payment.getByLabel('Bankgiro').inputValue(), '000-0000');
  assert.equal(await payment.getByLabel('IBAN').inputValue(), '');
  assert.equal(await payment.getByLabel('Sidfotstext på fakturan').inputValue(), 'Tack för uppdraget.');
  assert.equal(await payment.getByLabel('Nästa fakturanummer').inputValue(), '8');
});

test('misslyckat sparande av bolagsuppgifter behåller texten och visar felet', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY, upsert: () => ({ status: 500, json: { message: 'x' } }) });
  const { page } = app;
  const card = companyCard(page);
  await card.getByLabel('Säte').fill('Annan ort');
  await card.getByLabel('Godkänd för F-skatt').uncheck();
  await card.getByRole('button', { name: 'Spara bolagsuppgifter' }).click();
  await card.getByRole('alert').filter({ hasText: 'Något gick fel. Försök igen.' }).waitFor();
  assert.equal(await card.getByLabel('Säte').inputValue(), 'Annan ort');
  assert.equal(await card.getByLabel('Godkänd för F-skatt').isChecked(), false);
  assert.equal(await card.getByRole('button', { name: 'Spara bolagsuppgifter' }).isEnabled(), true);
  // Fortfarande osparat: appen frågar innan sidan lämnas.
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
});

test('osparade bolags- och betalningsuppgifter frågar innan sidan lämnas', async (t) => {
  for (const change of [
    (page) => companyCard(page).getByLabel('Adress').fill('Exempelgatan 2'),
    (page) => companyCard(page).getByLabel('Godkänd för F-skatt').uncheck(),
    (page) => paymentCard(page).getByLabel('IBAN').fill('SE00 0000 0000 0000 0000 0000'),
    (page) => paymentCard(page).getByLabel('Nästa fakturanummer').fill('9'),
  ]) {
    const app = await openSettings(t, { settings: SAVED_COMPANY });
    const { page } = app;
    await change(page);
    await page.getByRole('link', { name: 'Kunder' }).click();
    await page.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
    await page.getByRole('button', { name: 'Stanna' }).click();
    await page.getByRole('heading', { name: 'Inställningar' }).waitFor();
  }
});

test('sparade uppgifter frågar inte när sidan lämnas', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY, upsert: echo,
    extra: [{ path: /^\/rest\/v1\/customers/, reply: () => ({ json: [] }) }] });
  const { page } = app;
  await companyCard(page).getByLabel('Telefon').fill(' 000-000 00 00 ');
  await companyCard(page).getByRole('button', { name: 'Spara bolagsuppgifter' }).click();
  await companyCard(page).getByText('Bolagsuppgifterna är sparade.').waitFor();
  assert.equal(await companyCard(page).getByLabel('Telefon').inputValue(), '000-000 00 00');
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
});

test('nästa fakturanummer sparas med RPC:n', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY, extra: [rpcRoute(() => ({ status: 204 }))] });
  const { page } = app;
  const card = paymentCard(page);
  await card.getByLabel('Nästa fakturanummer').fill(' 12 ');
  await card.getByRole('button', { name: 'Spara fakturanummer' }).click();
  await card.getByText('Nästa fakturanummer är sparat.').waitFor();
  const [post] = writes(app);
  assert.equal(post.method, 'POST');
  assert.match(post.path, /^\/rest\/v1\/rpc\/set_next_invoice_number/);
  assert.deepEqual(post.body, { p_number: 12 });
  assert.equal(await card.getByLabel('Nästa fakturanummer').inputValue(), '12');
  assert.deepEqual(app.errors, []);
});

test('ogiltigt fakturanummer skickas inte', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY, extra: [rpcRoute(() => ({ status: 204 }))] });
  const { page } = app;
  const card = paymentCard(page);
  for (const bad of ['0', '-3', '1,5', 'tio', '', '99999999999999999999']) {
    await card.getByLabel('Nästa fakturanummer').fill(bad);
    await card.getByRole('button', { name: 'Spara fakturanummer' }).click();
    await card.getByRole('alert').filter({ hasText: NUMBER_ERROR }).waitFor();
  }
  assert.deepEqual(writes(app), []);
});

test('nummerfältet visas som text när en faktura har nummer', async (t) => {
  const app = await open(t, { settings: SAVED_COMPANY, extra: [invoicesRoute([{ id: 3 }])] });
  const { page } = app;
  const card = paymentCard(page);
  await card.getByText(LOCKED_NOTE).waitFor();
  const query = app.requests.find((r) => r.path.startsWith('/rest/v1/invoices'));
  assert.match(query.path, /^\/rest\/v1\/invoices\?select=id&number=not\.is\.null&limit=1$/);
  assert.equal(await card.getByLabel('Nästa fakturanummer').count(), 0);
  assert.equal(await card.getByRole('button', { name: 'Spara fakturanummer' }).count(), 0);
  assert.equal(await card.locator('.zb-settings__number').innerText(), '8');
});

test('låst fakturanummer från databasen visas som text', async (t) => {
  let locked = false;
  const settings = () => ({ json: [locked ? { ...SAVED_COMPANY, next_invoice_number: 11 } : SAVED_COMPANY] });
  const app = await openApp({
    hash: '#/installningar', now: NOW,
    routes: [
      { path: /^\/rest\/v1\/company_settings/, reply: settings },
      rpcRoute(() => { locked = true; return { status: 400, json: { code: 'ZB400', message: LOCKED_ERROR } }; }),
    ],
  });
  t.after(app.close);
  const { page } = app;
  const card = paymentCard(page);
  await card.getByLabel('Nästa fakturanummer').fill('20');
  await card.getByRole('button', { name: 'Spara fakturanummer' }).click();
  await card.getByText(LOCKED_NOTE).waitFor();
  await card.getByRole('alert').filter({ hasText: LOCKED_ERROR }).waitFor();
  // Numret hämtas på nytt, eftersom fakturor kan ha utfärdats sedan sidan visades.
  await page.waitForFunction(() => document.querySelector('.zb-settings__number')?.textContent === '11');
  assert.equal(await card.getByLabel('Nästa fakturanummer').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('misslyckat sparande av fakturanumret behåller texten', async (t) => {
  const app = await openSettings(t, { settings: SAVED_COMPANY, extra: [rpcRoute(() => ({ status: 500, json: { message: 'x' } }))] });
  const { page } = app;
  const card = paymentCard(page);
  await card.getByLabel('Nästa fakturanummer').fill('15');
  await card.getByRole('button', { name: 'Spara fakturanummer' }).click();
  await card.getByRole('alert').filter({ hasText: 'Något gick fel. Försök igen.' }).waitFor();
  assert.equal(await card.getByLabel('Nästa fakturanummer').inputValue(), '15');
  assert.equal(await card.getByRole('button', { name: 'Spara fakturanummer' }).isEnabled(), true);
});

// ---- Google Drive ----

const driveCard = (page) => page.getByRole('region', { name: 'Google Drive' });
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const FOLDER_ID = 'Fold3r_Id-0123456789';
const SHEET_LINK = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`;
const FOLDER_LINK = `https://drive.google.com/drive/u/0/folders/${FOLDER_ID}`;
const NOT_DRIVE = 'Det ser inte ut som en länk till Google Drive.';
const FOLDER_IN_SHEET = 'Det här är en länk till en mapp, inte ett kalkylark.';
const SHEET_IN_FOLDER = 'Det här är en länk till ett kalkylark, inte en mapp.';
const DENIED = 'Google nekade åtkomst. Anslut Drive igen och godkänn alla tre behörigheterna.';
const POPUP = 'Google-fönstret stängdes eller blockerades. Försök igen.';
const GUIDE = 'https://github.com/ZebastianOlsson/Zbstn/blob/main/docs/google-drive.md';
const SCOPES = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly '
  + 'https://www.googleapis.com/auth/drive.file';

const storedGoogle = (page) => page.evaluate(() => sessionStorage.getItem('zb.google'));
const googleReads = (app) => app.google.requests.filter((r) => /googleapis\.com$/.test(r.host) && r.host !== 'oauth2.googleapis.com');

test('inställningar: Drive-länkar sparas som id', async (t) => {
  const app = await openSettings(t, { upsert: echo });
  const card = driveCard(app.page);
  await card.getByLabel('Länk till kalkylarket').fill(` ${SHEET_LINK} `);
  await card.getByLabel('Länk till kvittomappen').fill(FOLDER_LINK);
  await card.getByRole('button', { name: 'Spara', exact: true }).click();
  await card.getByText('Drive-länkarna är sparade.').waitFor();
  const [post] = writes(app);
  assert.match(post.path, /^\/rest\/v1\/company_settings/);
  assert.equal(post.headers.prefer, 'return=representation,resolution=merge-duplicates');
  assert.deepEqual(post.body, { google_sheet_id: SHEET_ID, receipts_folder_id: FOLDER_ID });
  assert.deepEqual(googleReads(app), []);
  assert.deepEqual(app.errors, []);
});

test('inställningar: sparade Drive-id visas som länkar och kan tömmas', async (t) => {
  const app = await openSettings(t, {
    settings: { ...SAVED_COMPANY, google_sheet_id: SHEET_ID, receipts_folder_id: FOLDER_ID }, upsert: echo,
    extra: [{ path: /^\/rest\/v1\/customers/, reply: () => ({ json: [] }) }],
  });
  const { page } = app;
  const card = driveCard(page);
  assert.equal(await card.getByLabel('Länk till kalkylarket').inputValue(), `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`);
  assert.equal(await card.getByLabel('Länk till kvittomappen').inputValue(), `https://drive.google.com/drive/folders/${FOLDER_ID}`);
  await card.getByLabel('Länk till kvittomappen').fill('  ');
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await page.getByRole('button', { name: 'Stanna' }).click();
  await card.getByRole('button', { name: 'Spara', exact: true }).click();
  await card.getByText('Drive-länkarna är sparade.').waitFor();
  assert.deepEqual(writes(app)[0].body, { google_sheet_id: SHEET_ID, receipts_folder_id: null });
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
});

test('inställningar: ogiltig länk ger meddelande och sparar inget', async (t) => {
  const app = await openSettings(t, { upsert: echo });
  const card = driveCard(app.page);
  const cases = [
    ['https://example.com/inte-drive', FOLDER_LINK, NOT_DRIVE],
    [SHEET_LINK, 'kvitton', NOT_DRIVE],
    ['a/b c', '', NOT_DRIVE],
    // Ett id utan länk måste ha minst 25 tecken.
    ['', 'kvittomappen-2026', NOT_DRIVE],
    ['x'.repeat(24), '', NOT_DRIVE],
    // Länk till fel sorts fil.
    [FOLDER_LINK, '', FOLDER_IN_SHEET],
    ['', SHEET_LINK, SHEET_IN_FOLDER],
  ];
  for (const [sheet, folder, message] of cases) {
    await card.getByLabel('Länk till kalkylarket').fill(sheet);
    await card.getByLabel('Länk till kvittomappen').fill(folder);
    await card.getByRole('button', { name: 'Spara', exact: true }).click();
    await card.getByRole('alert').filter({ hasText: message }).waitFor();
    assert.equal(await card.getByRole('alert').innerText(), message);
  }
  assert.deepEqual(writes(app), []);
  assert.equal(await card.getByLabel('Länk till kvittomappen').inputValue(), SHEET_LINK);
});

test('inställningar: ett id utan länk med minst 25 tecken sparas', async (t) => {
  const app = await openSettings(t, { upsert: echo });
  const card = driveCard(app.page);
  const bare = 'Bare_Id-0123456789abcdefg'; // 25 tecken
  await card.getByLabel('Länk till kvittomappen').fill(bare);
  await card.getByRole('button', { name: 'Spara', exact: true }).click();
  await card.getByText('Drive-länkarna är sparade.').waitFor();
  assert.deepEqual(writes(app)[0].body, { google_sheet_id: null, receipts_folder_id: bare });
});

test('inställningar: utan 03_drive.sql visas en hänvisning och resten av sidan fungerar', async (t) => {
  const app = await openSettings(t, {
    settings: { default_hourly_rate_ore: 100000, last_backup_at: OLD }, extra: tableRoutes(),
    driveSelect: () => ({ status: 400, json: { code: '42703', message: 'column company_settings.google_sheet_id does not exist' } }),
    upsert: () => ({ status: 201, json: [{}] }),
  });
  const { page } = app;
  const card = driveCard(page);
  await card.getByText('Kör supabase/03_drive.sql i Supabase för att kunna spara Drive-länkarna.').waitFor();
  assert.equal(await card.getByLabel('Länk till kalkylarket').count(), 0);
  assert.equal(await card.getByRole('button', { name: 'Anslut Drive' }).count(), 1);
  assert.equal(await page.getByLabel('Standardtimpris (kr per timme)').inputValue(), '1 000');
  const downloading = page.waitForEvent('download');
  await backupCard(page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).click();
  await downloading;
  await backupCard(page).getByText('Senaste kopian: 2026-12-03').waitFor();
  assert.deepEqual(writes(app).map((w) => w.body), [{ last_backup_at: NOW_ISO }]);
});

test('inställningar: Anslut Drive sparar token i sessionStorage och visar Drive är ansluten', async (t) => {
  const app = await openSettings(t);
  const { page } = app;
  const card = driveCard(page);
  assert.equal(await storedGoogle(page), null);
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await card.getByText('Drive är ansluten').waitFor();
  await card.getByRole('button', { name: 'Koppla från' }).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Anslut Drive' }).count(), 0);
  assert.deepEqual(JSON.parse(await storedGoogle(page)),
    { accessToken: 'test-google-token', expiresAt: new Date(NOW).getTime() + 3600_000 });
  const local = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  assert.equal(local.includes('test-google-token'), false);
  // Googles skript laddades en gång och inloggningen bad om exakt de två läsande behörigheterna.
  assert.equal(app.google.requests.filter((r) => r.path === '/gsi/client').length, 1);
  const [login] = app.google.requests.filter((r) => r.path.startsWith('/fake/token'));
  const query = new URL(login.url).searchParams;
  assert.equal(query.get('client_id'), 'test-client-id.apps.googleusercontent.com');
  assert.equal(query.get('scope'), SCOPES);
  assert.deepEqual(googleReads(app), []);
  assert.deepEqual(writes(app), []);
  assert.deepEqual(app.errors, []);
});

test('inställningar: stängt fönster och nekad inloggning visar felet och Anslut Drive ligger kvar', async (t) => {
  const app = await openSettings(t, { google: { token: 'popup_closed' } });
  const { page } = app;
  const card = driveCard(page);
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await card.getByRole('alert').filter({ hasText: POPUP }).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Anslut Drive' }).isEnabled(), true);
  assert.equal(await storedGoogle(page), null);
  // Andra försöket: blockerat fönster ger samma mening.
  app.google.token = 'popup_failed_to_open';
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await waitUntil(() => app.google.requests.filter((r) => r.path.startsWith('/fake/token')).length === 2);
  await card.getByRole('button', { name: 'Anslut Drive' }).and(page.locator(':enabled')).waitFor();
  assert.equal(await card.getByRole('alert').innerText(), POPUP);
  // Tredje försöket: Google nekar.
  app.google.token = { error: 'access_denied' };
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await card.getByRole('alert').filter({ hasText: DENIED }).waitFor();
  // Fjärde försöket lyckas och tar bort felet.
  app.google.token = { access_token: 'test-google-token', expires_in: 3600, scope: SCOPES };
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await card.getByText('Drive är ansluten').waitFor();
  assert.equal(await card.getByRole('alert').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('inställningar: Koppla från tar bort token', async (t) => {
  const app = await openSettings(t);
  const { page } = app;
  const card = driveCard(page);
  await card.getByRole('button', { name: 'Anslut Drive' }).click();
  await card.getByRole('button', { name: 'Koppla från' }).click();
  await card.getByRole('button', { name: 'Anslut Drive' }).waitFor();
  assert.equal(await card.getByText('Drive är ansluten').count(), 0);
  assert.equal(await storedGoogle(page), null);
  await waitUntil(() => app.google.requests.some((r) => r.host === 'oauth2.googleapis.com'));
  const revoke = app.google.requests.find((r) => r.host === 'oauth2.googleapis.com');
  assert.equal(new URL(revoke.url).searchParams.get('token'), 'test-google-token');
  // Efter omladdning är Drive fortfarande frånkopplad.
  await page.reload();
  await driveCard(page).getByRole('button', { name: 'Anslut Drive' }).waitFor();
  assert.deepEqual(app.errors, []);
});

const revokes = (app) => app.google.requests.filter((r) => r.host === 'oauth2.googleapis.com');

test('inställningar: Koppla från efter omladdning återkallar token hos Google', async (t) => {
  const app = await openSettings(t);
  const { page } = app;
  await driveCard(page).getByRole('button', { name: 'Anslut Drive' }).click();
  await driveCard(page).getByText('Drive är ansluten').waitFor();
  await page.reload();
  const card = driveCard(page);
  await card.getByRole('button', { name: 'Koppla från' }).waitFor();
  await card.getByRole('button', { name: 'Koppla från' }).click();
  await card.getByRole('button', { name: 'Anslut Drive' }).waitFor();
  assert.equal(await storedGoogle(page), null);
  await waitUntil(() => revokes(app).length === 1);
  assert.equal(new URL(revokes(app)[0].url).searchParams.get('token'), 'test-google-token');
  // Skriptet förladdas när sidan ritas (en gång per sidladdning), så att återkallelsen inte väntar på det.
  assert.equal(app.google.requests.filter((r) => r.path === '/gsi/client').length, 2);
  assert.deepEqual(app.errors, []);
});

test('inställningar: ofrivillig utloggning tar bort Drive-token', async (t) => {
  let expired = false;
  const app = await openSettings(t, {
    upsert: () => (expired ? { status: 401, json: { code: 'PGRST301', message: 'JWT expired' } } : { status: 201, json: [{}] }),
    extra: [{
      method: 'POST', path: /^\/auth\/v1\/token\?grant_type=refresh_token$/,
      reply: () => ({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } }),
    }],
  });
  const { page } = app;
  await driveCard(page).getByRole('button', { name: 'Anslut Drive' }).click();
  await driveCard(page).getByText('Drive är ansluten').waitFor();
  expired = true;
  await page.getByLabel('Standardtimpris (kr per timme)').fill('900');
  await page.getByRole('button', { name: 'Spara timpris' }).click();
  await page.getByRole('dialog', { name: 'Logga in' }).getByText('Du har loggats ut. Logga in igen för att fortsätta.').waitFor();
  assert.equal(await storedGoogle(page), null);
  await waitUntil(() => revokes(app).length === 1);
});

test('inställningar: utan klient-id visas att Google-inloggningen inte är inställd', async (t) => {
  const app = await openSettings(t, { googleClientId: '' });
  const card = driveCard(app.page);
  await card.getByText('Google-inloggningen är inte inställd än. Se guiden.').waitFor();
  const link = card.getByRole('link', { name: 'Se guiden' });
  assert.equal(await link.getAttribute('href'), GUIDE);
  assert.equal(await card.getByRole('button', { name: 'Anslut Drive' }).count(), 0);
  assert.equal(await card.getByText('Drive är ansluten').count(), 0);
  // Länkarna går ändå att spara.
  assert.equal(await card.getByLabel('Länk till kalkylarket').isEnabled(), true);
  assert.deepEqual(app.google.requests, []);
});

// ---- Spara i Drive: API-nyckel, mappar och säkerhetskopia i Drive ----

const API_KEY = 'AIzaTEST_fake-key_0123456789';
const BACKUP_FOLDER_ID = 'Bkup_Id-0123456789';
const DRIVE_SAVED = { default_hourly_rate_ore: 100000, last_backup_at: FRESH };
const folderRow = (page, name) => driveCard(page).getByRole('group', { name });
const posted = (app) => writes(app).map((w) => w.body);
const uploads = (app) => app.google.requests.filter((r) => r.path.startsWith('/upload/drive/v3/files'));
const tokenRequests = (app) => app.google.requests.filter((r) => r.path.startsWith('/fake/token'));

/** Som openSettings, men med en Drive-token som läggs in av ett startskript när connected är sant. */
async function openDrive(t, { connected = true, ...options } = {}) {
  const app = await openSettings(t, { upsert: echo, ...options });
  if (connected) {
    await app.page.context().addInitScript(([token, expiresAt]) => {
      if (sessionStorage.getItem('zb.seeded')) return;
      sessionStorage.setItem('zb.seeded', '1');
      sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt }));
    }, [FAKE_GOOGLE_TOKEN, new Date(NOW).getTime() + 3600_000]);
    await app.page.reload();
    await app.page.getByRole('heading', { name: 'Inställningar' }).waitFor();
    await driveCard(app.page).getByRole('button', { name: 'Koppla från' }).waitFor();
    app.requests.length = 0;
  }
  return app;
}

test('drive: API-nyckeln sparas', async (t) => {
  const app = await openDrive(t, { connected: false });
  const card = driveCard(app.page);
  await card.getByLabel('API-nyckel för mappväljaren').fill(` ${API_KEY} `);
  await card.getByRole('button', { name: 'Spara nyckeln' }).click();
  await card.getByText('API-nyckeln är sparad.').waitFor();
  assert.deepEqual(posted(app), [{ google_api_key: API_KEY }]);
  assert.deepEqual(app.errors, []);
});

test('drive: en ogiltig API-nyckel sparas inte', async (t) => {
  const app = await openDrive(t, { connected: false });
  const card = driveCard(app.page);
  await card.getByLabel('API-nyckel för mappväljaren').fill('kort');
  await card.getByRole('button', { name: 'Spara nyckeln' }).click();
  await card.getByText('Det ser inte ut som en API-nyckel.').waitFor();
  assert.deepEqual(writes(app), []);
});

test('drive: osparad API-nyckel frågar innan sidan lämnas', async (t) => {
  const app = await openDrive(t, { connected: false });
  const { page } = app;
  await driveCard(page).getByLabel('API-nyckel för mappväljaren').fill(API_KEY);
  await page.getByRole('link', { name: 'Kunder' }).click();
  await page.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await page.getByRole('button', { name: 'Stanna' }).click();
  assert.equal(await driveCard(page).getByLabel('API-nyckel för mappväljaren').inputValue(), API_KEY);
});

test('drive: välj fakturamapp sparar id och namn', async (t) => {
  const app = await openDrive(t, { settings: { ...DRIVE_SAVED, google_api_key: API_KEY } });
  const row = folderRow(app.page, 'Fakturamapp');
  await row.getByText('Ingen mapp vald').waitFor();
  await row.getByRole('button', { name: 'Välj mapp' }).click();
  await driveCard(app.page).getByText('Fakturamappen är vald.').waitFor();
  assert.deepEqual(posted(app), [{ invoices_folder_id: FOLDER_ID, invoices_folder_name: 'Fakturor' }]);
  const link = row.getByRole('link', { name: 'Fakturor' });
  assert.equal(await link.getAttribute('href'), `https://drive.google.com/drive/folders/${FOLDER_ID}`);
  await row.getByRole('button', { name: 'Byt mapp' }).waitFor();
  assert.equal(await folderRow(app.page, 'Säkerhetskopiemapp').getByRole('button', { name: 'Välj mapp' }).count(), 1);
  assert.equal(tokenRequests(app).length, 0); // redan ansluten
  assert.deepEqual(app.errors, []);
});

test('drive: välj mapp ansluter Drive först när det behövs', async (t) => {
  const app = await openDrive(t, { connected: false, settings: { ...DRIVE_SAVED, google_api_key: API_KEY } });
  await folderRow(app.page, 'Säkerhetskopiemapp').getByRole('button', { name: 'Välj mapp' }).click();
  await driveCard(app.page).getByText('Säkerhetskopiemappen är vald.').waitFor();
  assert.equal(tokenRequests(app).length, 1);
  assert.deepEqual(posted(app), [{ backups_folder_id: FOLDER_ID, backups_folder_name: 'Fakturor' }]);
});

test('drive: avbruten väljare sparar inget', async (t) => {
  const app = await openDrive(t, { settings: { ...DRIVE_SAVED, google_api_key: API_KEY }, google: { picker: null } });
  const row = folderRow(app.page, 'Fakturamapp');
  await row.getByRole('button', { name: 'Välj mapp' }).click();
  await waitUntil(() => app.google.requests.some((r) => r.path === '/fake/picker'));
  await row.getByRole('button', { name: 'Välj mapp' }).and(app.page.locator(':enabled')).waitFor();
  assert.deepEqual(writes(app), []);
  assert.equal(await row.getByText('Ingen mapp vald').count(), 1);
});

test('drive: utan nyckel visas Lägg in API-nyckeln först.', async (t) => {
  const app = await openDrive(t, { connected: false, settings: DRIVE_SAVED });
  await folderRow(app.page, 'Fakturamapp').getByRole('button', { name: 'Välj mapp' }).click();
  await driveCard(app.page).getByText('Lägg in API-nyckeln först.').waitFor();
  assert.equal(tokenRequests(app).length, 0);
  assert.deepEqual(writes(app), []);
});

test('drive: utan 04 visas texten om 04_drive_spara.sql', async (t) => {
  const app = await openDrive(t, {
    settings: DRIVE_SAVED, extra: tableRoutes(),
    targetsSelect: () => ({ status: 400, json: { code: '42703', message: 'column company_settings.invoices_folder_id does not exist' } }),
  });
  const card = driveCard(app.page);
  await card.getByText('Kör supabase/04_drive_spara.sql i Supabase för att kunna spara i Drive.').waitFor();
  assert.equal(await card.getByLabel('API-nyckel för mappväljaren').count(), 0);
  assert.equal(await card.getByRole('group', { name: 'Fakturamapp' }).count(), 0);
  assert.equal(await card.getByLabel('Länk till kalkylarket').count(), 1);
  assert.equal(await backupCard(app.page).getByRole('button', { name: 'Spara i Drive' }).count(), 0);
  assert.equal(await backupCard(app.page).getByRole('button', { name: 'Ladda ned säkerhetskopia' }).count(), 1);
});

const BACKUP_SAVED = { ...DRIVE_SAVED, google_api_key: API_KEY, backups_folder_id: BACKUP_FOLDER_ID, backups_folder_name: 'Kopior' };

test('kopia: Spara i Drive laddar upp och sätter datumet', async (t) => {
  const app = await openDrive(t, { settings: BACKUP_SAVED, extra: tableRoutes() });
  const { page } = app;
  const card = backupCard(page);
  await card.getByText('Hela databasen sparas som en JSON-fil, i Drive eller på din dator.').waitFor();
  assert.match(await card.getByRole('button', { name: 'Ladda ned säkerhetskopia' }).getAttribute('class'), /zb-btn--ghost/);
  const done = page.evaluate(() => new Promise((resolve) => {
    window.addEventListener('zb:backup-done', (e) => resolve(e.detail.lastBackupAt), { once: true });
  }));
  await card.getByRole('button', { name: 'Spara i Drive' }).click();
  await card.getByText('Säkerhetskopian är sparad i Drive.').waitFor();
  const [upload] = uploads(app);
  const body = upload.bytes.toString('utf8');
  assert.match(body, /zbstn-sakerhetskopia-2026-12-03\.json/);
  assert.ok(body.includes('"parents":["Bkup_Id-0123456789"]'));
  assert.deepEqual(posted(app), [{ last_backup_at: NOW_ISO }]);
  await card.getByText('Senaste kopian: 2026-12-03').waitFor();
  assert.equal(await done, NOW_ISO);
  assert.deepEqual(app.errors, []);
});

test('kopia: Spara i Drive ansluter Drive först när det behövs', async (t) => {
  const app = await openDrive(t, { connected: false, settings: BACKUP_SAVED, extra: tableRoutes() });
  await backupCard(app.page).getByRole('button', { name: 'Spara i Drive' }).click();
  await backupCard(app.page).getByText('Säkerhetskopian är sparad i Drive.').waitFor();
  assert.equal(tokenRequests(app).length, 1);
  assert.equal(uploads(app).length, 1);
});

test('kopia: borttagen mapp ger tydligt fel', async (t) => {
  const app = await openDrive(t, {
    settings: BACKUP_SAVED, extra: tableRoutes(),
    google: { upload: () => ({ status: 404, json: { error: { message: 'File not found' } } }) },
  });
  await backupCard(app.page).getByRole('button', { name: 'Spara i Drive' }).click();
  await app.page.getByText('Mappen hittades inte i Drive. Välj mappen igen i Inställningar.').waitFor();
  assert.deepEqual(writes(app), []);
  await backupCard(app.page).getByText('Senaste kopian: 2026-11-20').waitFor();
});

test('kopia: om datumet inte kan sparas sägs det att kopian är sparad i Drive', async (t) => {
  const app = await openDrive(t, {
    settings: BACKUP_SAVED, extra: tableRoutes(), upsert: () => ({ status: 500, json: { message: 'x' } }),
  });
  await backupCard(app.page).getByRole('button', { name: 'Spara i Drive' }).click();
  await app.page.getByText('Säkerhetskopian är sparad i Drive, men datumet kunde inte sparas: Något gick fel. Försök igen.').waitFor();
  assert.equal(uploads(app).length, 1);
  await backupCard(app.page).getByText('Senaste kopian: 2026-11-20').waitFor();
});

test('kopia: utan vald mapp finns bara nedladdningen', async (t) => {
  const app = await openDrive(t, { settings: { ...DRIVE_SAVED, google_api_key: API_KEY } });
  const card = backupCard(app.page);
  await card.getByText('Välj en säkerhetskopiemapp under Google Drive för att spara kopian där.').waitFor();
  assert.equal(await card.getByRole('button', { name: 'Spara i Drive' }).count(), 0);
  assert.match(await card.getByRole('button', { name: 'Ladda ned säkerhetskopia' }).getAttribute('class'), /zb-btn--primary/);
});

test('kopia: väljs mappen på samma sida visas Spara i Drive direkt', async (t) => {
  const app = await openDrive(t, { settings: { ...DRIVE_SAVED, google_api_key: API_KEY } });
  await folderRow(app.page, 'Säkerhetskopiemapp').getByRole('button', { name: 'Välj mapp' }).click();
  const card = backupCard(app.page);
  await card.getByRole('button', { name: 'Spara i Drive' }).waitFor();
  assert.equal(await card.getByText('Välj en säkerhetskopiemapp under Google Drive för att spara kopian där.').count(), 0);
  assert.match(await card.getByRole('button', { name: 'Ladda ned säkerhetskopia' }).getAttribute('class'), /zb-btn--ghost/);
});

// ---- Räkenskapsår ----

const fiscalCard = (page) => page.getByRole('region', { name: 'Räkenskapsår' });

test('räkenskapsår: sparas, visar året nu och kan tömmas', async (t) => {
  const app = await openSettings(t, { upsert: (req) => ({ status: 201, json: [req.body] }) });
  const region = fiscalCard(app.page);
  await region.getByText('Appen räknar med kalenderår.').waitFor();
  await region.getByLabel('Första räkenskapsåret börjar').fill('2026-01-10');
  await region.getByLabel('Första räkenskapsåret slutar').fill('2026-02-28');
  await region.getByRole('button', { name: 'Spara räkenskapsår' }).click();
  await region.getByText('Räkenskapsåret är sparat.').waitFor();
  await region.getByText('Räkenskapsåret nu: 2026-03-01 – 2027-02-28.').waitFor();
  await region.getByLabel('Första räkenskapsåret börjar').fill('');
  await region.getByLabel('Första räkenskapsåret slutar').fill('');
  await region.getByRole('button', { name: 'Spara räkenskapsår' }).click();
  await region.getByText('Appen räknar med kalenderår.').waitFor();
  assert.deepEqual(writes(app).map((r) => r.body), [
    { first_fiscal_year_start: '2026-01-10', first_fiscal_year_end: '2026-02-28' },
    { first_fiscal_year_start: null, first_fiscal_year_end: null },
  ]);
  assert.deepEqual(app.errors, []);
});

test('räkenskapsår: ogiltiga datum sparas inte', async (t) => {
  const app = await openSettings(t);
  const region = fiscalCard(app.page);
  await region.getByLabel('Första räkenskapsåret börjar').fill('2026-01-10');
  await region.getByRole('button', { name: 'Spara räkenskapsår' }).click();
  await region.getByText('Fyll i både start och slut, eller lämna båda tomma för kalenderår.').waitFor();
  await region.getByLabel('Första räkenskapsåret slutar').fill('2026-12-30');
  await region.getByRole('button', { name: 'Spara räkenskapsår' }).click();
  await region.getByText('Räkenskapsåret måste sluta den sista dagen i en månad.').waitFor();
  assert.deepEqual(writes(app), []);
  assert.deepEqual(app.errors, []);
});

test('räkenskapsår: utan databasfilen 05 fungerar resten av sidan och kortet säger vad som saknas', async (t) => {
  const app = await openSettings(t);
  await app.page.route('**/rest/v1/company_settings?select=first_fiscal_year_start*', (route) => route.fulfill({
    status: 400, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json',
    body: JSON.stringify({ code: '42703', message: 'column company_settings.first_fiscal_year_start does not exist' }),
  }));
  await app.page.reload();
  await fiscalCard(app.page).getByText('Kör supabase/05_rakenskapsar.sql i Supabase för att kunna ställa in räkenskapsåret.').waitFor();
  assert.equal(await rateForm(app.page).count(), 1);
  assert.deepEqual(app.errors, []);
});
