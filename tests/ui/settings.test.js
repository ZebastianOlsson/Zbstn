import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openApp } from './harness.js';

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

/** settings: raden i company_settings (eller null); extra: fler routes; upsert: svar på POST. */
async function open(t, { settings = null, extra = [], upsert, hash = '#/installningar' } = {}) {
  const app = await openApp({
    hash, now: NOW,
    routes: [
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
  assert.deepEqual(Object.keys(file.tables),
    ['company_settings', 'customers', 'projects', 'import_batches', 'time_entries']);
  assert.equal(file.tables.time_entries.length, 1003);
  assert.equal(file.tables.customers.length, 1);
  await backupCard(page).getByText('Senaste kopian: 2026-12-03').waitFor();
  const posts = writes(app);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].headers.prefer, 'return=representation,resolution=merge-duplicates');
  assert.deepEqual(posts[0].body, { last_backup_at: NOW_ISO });
  assert.deepEqual(app.errors, []);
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
