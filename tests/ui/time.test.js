import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp, TEST_SESSION } from './harness.js';

const NOW = '2026-12-03T10:00:00Z';
const NETWORK = 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.';
const KUND = { id: 1, name: 'Kund AB', is_active: true };
const EXEMPEL = { id: 2, name: 'Exempelbolaget AB', is_active: true };
const LOPANDE = { id: 10, customer_id: 1, name: 'Löpande', is_active: true };
const EX_LOPANDE = { id: 20, customer_id: 2, name: 'Löpande', is_active: true };

const entry = (id, date, minutes, notes = '', project_id = 10, invoice_id = null) => ({ id, date, minutes, notes, project_id, invoice_id });
const INVOICES = { 3: { number: 7, status: 'issued' }, 4: { number: null, status: 'draft' }, 5: { number: 6, status: 'paid' } };

/**
 * En låtsad databas för tidposter: GET filtrerar på datum, projekt och id, POST/PATCH/DELETE ändrar raderna.
 * hooks.post/patch/del(req) kan returnera ett eget svar (eller kasta för nätfel) i stället för standardsvaret.
 */
function fakeDb({ entries = [], customers = [KUND, EXEMPEL], projects = [LOPANDE, EX_LOPANDE], hooks = {} } = {}) {
  const db = { entries: entries.map((e) => ({ invoice_id: null, ...e })), nextId: 100 };
  const toApi = (e) => {
    const p = projects.find((x) => x.id === e.project_id);
    const c = customers.find((x) => x.id === p.customer_id);
    return { ...e, projects: { name: p.name, customer_id: p.customer_id, customers: { name: c.name } }, invoices: INVOICES[e.invoice_id] ?? null };
  };
  const matching = (path) => {
    let rows = db.entries;
    for (const [key, value] of new URLSearchParams(path.split('?')[1])) {
      if (!['date', 'id', 'project_id'].includes(key)) continue;
      const [op, arg] = [value.slice(0, value.indexOf('.')), value.slice(value.indexOf('.') + 1)];
      rows = rows.filter((r) => {
        const v = String(r[key]);
        return op === 'eq' ? v === arg : op === 'gte' ? v >= arg : op === 'lte' ? v <= arg : true;
      });
    }
    return rows;
  };
  const sorted = (rows) => [...rows].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
  const routes = [
    { path: /^\/rest\/v1\/customers\?/, reply: () => ({ json: customers }) },
    { path: /^\/rest\/v1\/projects\?/, reply: () => ({ json: projects }) },
    { path: /^\/rest\/v1\/time_entries\?/, reply: (req) => ({ json: sorted(matching(req.path)).map(toApi) }) },
    {
      method: 'POST', path: /^\/rest\/v1\/time_entries/, reply: async (req) => {
        const custom = await hooks.post?.(req);
        if (custom) return custom;
        const row = { id: db.nextId++, invoice_id: null, ...req.body };
        db.entries.push(row);
        return { status: 201, json: [toApi(row)] };
      },
    },
    {
      method: 'PATCH', path: /^\/rest\/v1\/time_entries/, reply: async (req) => {
        const custom = await hooks.patch?.(req);
        if (custom) return custom;
        const rows = matching(req.path);
        for (const r of rows) Object.assign(r, req.body);
        return { json: rows.map(toApi) };
      },
    },
    {
      method: 'DELETE', path: /^\/rest\/v1\/time_entries/, reply: (req) => {
        const gone = matching(req.path);
        db.entries = db.entries.filter((r) => !gone.includes(r));
        return { json: gone.map(toApi) };
      },
    },
  ];
  return { db, routes };
}

async function open(t, { entries, customers, projects, hooks, hash = '#/tid', now = NOW, before, routes = [] } = {}) {
  const fake = fakeDb({ entries, customers, projects, hooks });
  const app = await openApp({ hash, now, routes: [...routes, ...fake.routes] });
  t.after(app.close);
  if (before) {
    await app.page.evaluate(before);
    await app.page.reload();
  }
  await app.page.locator('.zb-time__list[data-state="ready"], .zb-time__list[data-state="error"]').waitFor();
  return { ...app, db: fake.db, quick: app.page.getByRole('form', { name: 'Ny tid' }) };
}

const writes = (app) => app.requests.filter((r) => r.method !== 'GET');
const rowFor = (page, text) => page.locator('.zb-time__row', { hasText: text });

async function waitUntil(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (fn()) return;
  }
  throw new Error('Väntade förgäves');
}

test('spara dag skickar minuter och normaliserade anteckningar', async (t) => {
  const app = await open(t, { before: () => localStorage.setItem('zb.lastProject', '10') });
  const { page, quick } = app;
  assert.equal(await quick.getByLabel('Projekt').inputValue(), '10');
  await quick.getByLabel('Timmar').fill('7,5');
  await quick.getByLabel('Anteckningar').fill('a\n  b');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  // Listan har laddats om och visar den nya posten.
  await rowFor(page, '2026-12-03').waitFor();
  const [post] = writes(app);
  assert.equal(post.method, 'POST');
  assert.deepEqual(post.body, { date: '2026-12-03', project_id: 10, minutes: 450, notes: '- a\n  - b' });
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), '');
  assert.equal(await quick.getByLabel('Datum').inputValue(), '2026-12-03');
  assert.equal(await quick.getByLabel('Projekt').inputValue(), '10');
  assert.equal(await page.evaluate(() => localStorage.getItem('zb.lastProject')), '10');
  assert.deepEqual(app.errors, []);
});

test('förvalt datum är dagens lokala datum', async (t) => {
  const app = await open(t, { now: '2026-12-03T23:30:00Z' });
  const { page, quick } = app;
  assert.equal(await quick.getByLabel('Datum').inputValue(), '2026-12-04');
  assert.equal(await page.evaluate(() => document.activeElement?.name), 'hours');
  assert.equal(await page.getByRole('heading', { name: 'December 2026' }).count(), 1);
});

test('samma dag: lägg ihop uppdaterar befintlig post', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')] });
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('7,5');
  await quick.getByLabel('Anteckningar').fill('b');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByText('Det finns redan 7,5 h för Kund AB – Löpande 2026-12-03.').waitFor();
  assert.deepEqual(writes(app), []);
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await rowFor(page, '15 h').waitFor();
  const [patch, ...rest] = writes(app);
  assert.deepEqual(rest, []);
  assert.equal(patch.method, 'PATCH');
  assert.match(patch.path, /^\/rest\/v1\/time_entries\?id=eq\.5$/);
  assert.deepEqual(patch.body, { minutes: 900, notes: '- a\n- b' });
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '');
  assert.equal(await quick.getByText('Det finns redan').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('samma dag: spara separat skapar en ny post', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')] });
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('button', { name: 'Spara separat' }).click();
  await rowFor(page, '1 h').waitFor();
  const [post, ...rest] = writes(app);
  assert.deepEqual(rest, []);
  assert.deepEqual(post.body, { date: '2026-12-03', project_id: 10, minutes: 60, notes: '' });
});

test('samma dag utanför månaden frågas i databasen och läggs ihop med högsta id', async (t) => {
  const app = await open(t, { entries: [entry(7, '2026-10-05', 60, '- x'), entry(8, '2026-10-05', 120, '- y')] });
  const { page, quick } = app;
  await quick.getByLabel('Datum').fill('2026-10-05');
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByText('Det finns redan 3 h för Kund AB – Löpande 2026-10-05.').waitFor();
  const lookup = app.requests.find((r) => r.path.includes('date=eq.2026-10-05'));
  assert.match(lookup.path, /project_id=eq\.10/);
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await page.waitForFunction(() => document.querySelector('input[name="hours"]').value === '');
  const [patch] = writes(app);
  assert.match(patch.path, /id=eq\.8$/);
  assert.deepEqual(patch.body, { minutes: 180, notes: '- y' });
});

test('nätfel: formuläret behåller texten och knappen blir klickbar', async (t) => {
  const app = await open(t, {
    hooks: { post: () => { throw new Error('nätet är nere'); } },
  });
  const { quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('7,5');
  await quick.getByLabel('Anteckningar').fill('genomgång\n  underpunkt');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('alert').filter({ hasText: NETWORK }).waitFor();
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '7,5');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'genomgång\n  underpunkt');
  assert.equal(await quick.getByLabel('Datum').inputValue(), '2026-12-03');
  assert.equal(await quick.getByLabel('Projekt').inputValue(), '10');
  assert.equal(await quick.getByRole('button', { name: 'Spara dag' }).isDisabled(), false);
});

test('databasens fel visas ordagrant och texten ligger kvar', async (t) => {
  const app = await open(t, {
    hooks: { post: () => ({ status: 400, json: { code: 'ZB400', message: 'Välj ett projekt.' } }) },
  });
  const { quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('2');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Välj ett projekt.' }).waitFor();
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '2');
});

test('dubbelklick sparar en gång', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const app = await open(t, { hooks: { post: async () => { await gate; } } });
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('3');
  await quick.getByRole('button', { name: 'Spara dag' }).dblclick();
  await quick.getByLabel('Timmar').press('Control+Enter');
  await waitUntil(() => writes(app).length >= 1);
  release();
  await page.waitForFunction(() => document.querySelector('input[name="hours"]').value === '');
  await rowFor(page, '3 h').waitFor();
  assert.equal(writes(app).length, 1);
});

test('Ctrl+Enter sparar dagen', async (t) => {
  const app = await open(t);
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('20');
  await quick.getByLabel('Timmar').fill('4');
  await quick.getByLabel('Anteckningar').press('Control+Enter');
  await rowFor(page, 'Exempelbolaget AB').waitFor();
  assert.equal(writes(app)[0].body.project_id, 20);
});

test('ogiltiga timmar visar tipset', async (t) => {
  const app = await open(t);
  const { quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('abc');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Skriv timmar som 7 eller 7,5.' }).waitFor();
  await quick.getByLabel('Timmar').fill('25');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Timmar måste vara mellan 0 och 24.' }).waitFor();
  assert.deepEqual(writes(app), []);
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '25');
});

test('utan valt projekt skickas inget', async (t) => {
  const app = await open(t);
  const { quick } = app;
  assert.equal(await quick.getByLabel('Projekt').inputValue(), '');
  await quick.getByLabel('Timmar').fill('2');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Välj ett projekt.' }).waitFor();
  assert.deepEqual(writes(app), []);
});

test('senast använda projekt som blivit inaktivt förväljs inte', async (t) => {
  const app = await open(t, {
    projects: [LOPANDE, EX_LOPANDE, { id: 11, customer_id: 1, name: 'Avslutat', is_active: false }],
    before: () => localStorage.setItem('zb.lastProject', '11'),
  });
  const select = app.quick.getByLabel('Projekt');
  assert.equal(await select.inputValue(), '');
  assert.equal(await select.locator('option[value="11"]').count(), 0);
});

test('månadslistan visar veckosumma och hela veckan', async (t) => {
  const week50 = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
    .map((d, i) => entry(20 + i, d, 450, '- byggde exportfunktion'));
  const app = await open(t, {
    hash: '#/tid?m=2026-12',
    entries: [
      entry(1, '2026-11-30', 480, '- förra månaden'),
      entry(2, '2026-12-01', 450, '- genomgång av kravlista\n  - underpunkt\n- möte med beställaren'),
      entry(3, '2026-12-03', 450, '- skrev dokumentation'),
      ...week50,
    ],
  });
  const { page } = app;
  const range = app.requests.find((r) => r.path.startsWith('/rest/v1/time_entries'));
  assert.match(range.path, /date=gte\.2026-11-30&date=lte\.2027-01-03&order=date\.desc,id\.desc&limit=1000&offset=0$/);
  assert.equal(await page.locator('.zb-time__summary').innerText(), '52,5 h · 7 dagar · snitt 7,5 h/dag');
  const weeks = page.locator('.zb-time__week');
  assert.equal(await weeks.count(), 2);
  const v50 = await weeks.nth(0).locator('.zb-time__weekhead').innerText();
  const v49 = await weeks.nth(1).locator('.zb-time__weekhead').innerText();
  assert.match(v50, /V\. 50\s+37,5 h/);
  assert.doesNotMatch(v50, /hela veckan/);
  assert.match(v49, /V\. 49\s+15 h\s+\(hela veckan 23 h\)/);
  // November-dagen räknas i hela veckan men visas inte.
  assert.equal(await rowFor(page, '2026-11-30').count(), 0);
  const row = rowFor(page, '2026-12-01');
  assert.match(await row.innerText(), /2026-12-01\s+tis\s+Kund AB\s+7,5 h\s+genomgång av kravlista · möte med beställaren/);
});

test('tom månad visar Ingen tid', async (t) => {
  const app = await open(t);
  await app.page.getByText('Ingen tid i december 2026.').waitFor();
  assert.equal(await app.page.locator('.zb-time__summary').innerText(), '0 h · 0 dagar · snitt 0 h/dag');
});

test('kundfiltret i adressen filtrerar listan och summan', async (t) => {
  const app = await open(t, {
    hash: '#/tid?m=2026-12&kund=2',
    entries: [entry(1, '2026-12-01', 450), entry(2, '2026-12-02', 120, '', 20)],
  });
  const { page } = app;
  assert.equal(await page.getByLabel('Kund', { exact: true }).inputValue(), '2');
  assert.equal(await page.locator('.zb-time__row').count(), 1);
  assert.equal(await page.locator('.zb-time__summary').innerText(), '2 h · 1 dag · snitt 2 h/dag');
  await page.getByLabel('Kund', { exact: true }).selectOption('');
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-12');
  await page.locator('.zb-time__row').nth(1).waitFor();
});

test('◂ ▸ byter månad i adressen och behåller osparad snabbinmatning', async (t) => {
  const app = await open(t, { hash: '#/tid?m=garbage', entries: [entry(1, '2026-11-20', 60)] });
  const { page, quick } = app;
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  await quick.getByLabel('Timmar').fill('6');
  await quick.getByLabel('Anteckningar').fill('halvskriven punkt');
  await page.getByRole('button', { name: 'Föregående månad' }).click();
  await page.getByRole('heading', { name: 'November 2026' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid?m=2026-11');
  await rowFor(page, '2026-11-20').waitFor();
  const quickNow = page.getByRole('form', { name: 'Ny tid' });
  assert.equal(await quickNow.getByLabel('Timmar').inputValue(), '6');
  assert.equal(await quickNow.getByLabel('Anteckningar').inputValue(), 'halvskriven punkt');
  await page.getByRole('button', { name: 'Nästa månad' }).click();
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid?m=2026-12');
});

test('omritad sida följer dagens datum om ägaren inte ändrat datumet', async (t) => {
  const app = await open(t, { now: '2026-12-03T22:50:00Z' });
  const { page, quick } = app;
  await quick.getByLabel('Timmar').fill('6');
  // Klockan passerar midnatt (lokal tid) innan sidan ritas om.
  await page.clock.setFixedTime('2026-12-03T23:10:00Z');
  await page.getByRole('button', { name: 'Nästa månad' }).click();
  await page.getByRole('heading', { name: 'Januari 2027' }).waitFor();
  const quickNow = page.getByRole('form', { name: 'Ny tid' });
  assert.equal(await quickNow.getByLabel('Datum').inputValue(), '2026-12-04');
  assert.equal(await quickNow.getByLabel('Timmar').inputValue(), '6');
});

test('redigera och ta bort en rad', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a\n  - b')] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  assert.equal(await editor.getByLabel('Datum').inputValue(), '2026-12-03');
  assert.equal(await editor.getByLabel('Projekt').inputValue(), '10');
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '7,5');
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), '- a\n  - b');
  await editor.getByLabel('Timmar').fill('8');
  await editor.getByLabel('Datum').fill('2026-12-02');
  await editor.getByRole('button', { name: 'Spara' }).click();
  await rowFor(page, '2026-12-02').waitFor();
  assert.equal(await editor.count(), 0);
  const [patch] = writes(app);
  assert.match(patch.path, /^\/rest\/v1\/time_entries\?id=eq\.5$/);
  assert.deepEqual(patch.body, { date: '2026-12-02', project_id: 10, minutes: 480, notes: '- a\n  - b' });
  assert.match(await rowFor(page, '2026-12-02').innerText(), /8 h/);

  await rowFor(page, '2026-12-02').click();
  await editor.getByRole('button', { name: 'Ta bort' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Ta bort' }).click();
  await page.getByText('Ingen tid i december 2026.').waitFor();
  const del = writes(app)[1];
  assert.equal(del.method, 'DELETE');
  assert.match(del.path, /^\/rest\/v1\/time_entries\?id=eq\.5$/);
  assert.deepEqual(app.errors, []);
});

test('ta bort kan ångras i bekräftelsen och Avbryt stänger redigeringen', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByRole('button', { name: 'Ta bort' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Avbryt' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await editor.count(), 1);
  await editor.getByRole('button', { name: 'Avbryt' }).click();
  await rowFor(page, '2026-12-03').waitFor();
  assert.equal(await editor.count(), 0);
  assert.deepEqual(writes(app), []);
});

test('redigering visar radens inaktiva projekt som val', async (t) => {
  const old = { id: 11, customer_id: 1, name: 'Avslutat', is_active: false };
  const app = await open(t, { projects: [LOPANDE, EX_LOPANDE, old], entries: [entry(5, '2026-12-03', 60, '', 11)] });
  await rowFor(app.page, '2026-12-03').click();
  const select = app.page.getByRole('form', { name: 'Redigera tid' }).getByLabel('Projekt');
  assert.equal(await select.inputValue(), '11');
  assert.equal(await select.locator('option:checked').innerText(), 'Kund AB – Avslutat');
});

test('osparade ändringar i en öppen rad släpps inte utan att fråga', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450), entry(6, '2026-12-02', 120)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  // Annan rad: frågan besvaras med Avbryt och redigeringen ligger kvar.
  await rowFor(page, '2026-12-02').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fortsätt redigera' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await editor.getByLabel('Datum').inputValue(), '2026-12-03');
  // Månadsbyte: samma fråga, och adressen ändras inte.
  await page.getByRole('button', { name: 'Nästa månad' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fortsätt redigera' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => location.hash), '#/tid');
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  // Svaret Släng öppnar den andra raden.
  await rowFor(page, '2026-12-02').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Släng ändringarna' }).click();
  await page.waitForFunction(() => document.querySelector('form[aria-label="Redigera tid"] input[name="date"]')?.value === '2026-12-02');
  assert.deepEqual(writes(app), []);
});

test('sparad snabbinmatning rör inte texten i en öppen redigering', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-01', 450)] });
  const { page, quick } = app;
  await rowFor(page, '2026-12-01').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Anteckningar').fill('halvskriven ändring');
  await quick.getByLabel('Projekt').selectOption('20');
  await quick.getByLabel('Timmar').fill('2');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await rowFor(page, 'Exempelbolaget AB').waitFor();
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), 'halvskriven ändring');
});

test('sparad redigering rör inte texten i snabbinmatningen', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-01', 450)] });
  const { page, quick } = app;
  await quick.getByLabel('Timmar').fill('3');
  await quick.getByLabel('Anteckningar').fill('påbörjad dag');
  await rowFor(page, '2026-12-01').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('6');
  await editor.getByRole('button', { name: 'Spara' }).click();
  await rowFor(page, '6 h').waitFor();
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '3');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'påbörjad dag');
});

test('misslyckad redigering behåller texten och visar felet', async (t) => {
  const app = await open(t, {
    entries: [entry(5, '2026-12-01', 450)],
    hooks: { patch: () => ({ status: 400, json: { code: 'ZB400', message: 'Timmar måste vara mellan 0 och 24.' } }) },
  });
  const { page } = app;
  await rowFor(page, '2026-12-01').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('5');
  await editor.getByRole('button', { name: 'Spara' }).click();
  await editor.getByRole('alert').filter({ hasText: 'Timmar måste vara mellan 0 och 24.' }).waitFor();
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '5');
  assert.equal(await editor.getByRole('button', { name: 'Spara' }).isDisabled(), false);
});

test('listan som inte går att hämta visar felet men snabbinmatningen fungerar', async (t) => {
  const fake = fakeDb();
  const app = await openApp({
    now: NOW,
    routes: [{ path: /^\/rest\/v1\/time_entries\?/, reply: () => { throw new Error('nere'); } }, ...fake.routes],
  });
  t.after(app.close);
  const { page } = app;
  await page.locator('.zb-time__list').getByRole('alert').filter({ hasText: NETWORK }).waitFor();
  assert.equal(await page.getByRole('form', { name: 'Ny tid' }).getByLabel('Timmar').count(), 1);
});

test('lägg ihop med en öppen rad som har osparade ändringar skickas inte', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')] });
  const { page, quick } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Anteckningar').fill('ändrad text');
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByLabel('Anteckningar').fill('ny punkt');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Spara eller avbryt redigeringen av raden först.' }).waitFor();
  assert.deepEqual(writes(app), []);
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), 'ändrad text');
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '1');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'ny punkt');
});

test('lägg ihop stänger en öppen rad utan ändringar och lägger ihop', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')] });
  const { page, quick } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.waitFor();
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await rowFor(page, '8,5 h').waitFor();
  assert.equal(await editor.count(), 0);
  const [patch] = writes(app);
  assert.deepEqual(patch.body, { minutes: 510, notes: '- a' });
});

const navLink = (page, name) => page.getByRole('navigation').getByRole('link', { name });
const unloadBlocked = (page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

test('osparad redigering: menyn frågar, och Stanna behåller sidan och texten', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  assert.equal(await unloadBlocked(page), true);
  await navLink(page, 'Kunder').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await dialog.getByRole('button', { name: 'Stanna' }).click();
  // Dialogen döljs innan svaret används; vänta tills adressen är återställd.
  await page.waitForFunction(() => location.hash === '#/tid' && !document.querySelector('dialog'));
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await page.getByRole('heading', { name: 'Kunder' }).count(), 0);
  assert.deepEqual(app.errors, []);
});

test('osparad redigering: stängd flik frågar även i äldre webbläsare (returnValue)', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  await page.getByRole('form', { name: 'Redigera tid' }).getByLabel('Timmar').fill('9');
  const returnValue = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    let value;
    Object.defineProperty(event, 'returnValue', { get: () => value, set: (v) => { value = v; }, configurable: true });
    window.dispatchEvent(event);
    return value;
  });
  assert.equal(returnValue, '');
});

test('redigerad post som inte finns längre: meddelandet visas och redigeringen ligger kvar', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')], hooks: { patch: () => ({ json: [] }) } });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  await editor.getByLabel('Anteckningar').fill('- ändrad');
  await editor.getByRole('button', { name: 'Spara' }).click();
  await editor.getByRole('alert').filter({ hasText: 'Posten finns inte längre.' }).waitFor();
  assert.equal(await editor.count(), 1);
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), '- ändrad');
  assert.equal(await editor.getByRole('button', { name: 'Spara' }).isEnabled(), true);
  assert.equal(await unloadBlocked(page), true);
  assert.deepEqual(app.errors, []);
});

test('osparad redigering: Lämna byter sida och vakten följer inte med', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  await page.getByRole('form', { name: 'Redigera tid' }).getByLabel('Timmar').fill('9');
  await navLink(page, 'Kunder').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Lämna' }).click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/kunder');
  assert.equal(await unloadBlocked(page), false);
});

test('sida utan osparad inmatning byter sida utan fråga', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click(); // öppen men orörd redigering
  assert.equal(await unloadBlocked(page), false);
  await navLink(page, 'Kunder').click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
});

test('text i snabbinmatningen: Logga ut frågar först', async (t) => {
  const app = await open(t);
  const { page, quick } = app;
  await quick.getByLabel('Anteckningar').fill('påbörjad dag');
  await page.getByRole('button', { name: 'Logga ut' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Stanna' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.notEqual(await page.evaluate(() => localStorage.getItem('zb.session')), null);
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'påbörjad dag');
  await page.getByRole('button', { name: 'Logga ut' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Lämna' }).click();
  await page.getByRole('button', { name: 'Logga in' }).waitFor();
});

/** Öppnar #/tid, går till november med ◂ och skriver i redigeringen av en novemberrad. */
async function dirtyEditorInNovember(t) {
  const app = await open(t, { entries: [entry(5, '2026-11-20', 450)] });
  const { page } = app;
  await page.getByRole('button', { name: 'Föregående månad' }).click();
  await rowFor(page, '2026-11-20').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  return { ...app, editor };
}

test('bakåt i webbläsaren med osparad redigering frågar, och Stanna behåller texten', async (t) => {
  const { page, editor } = await dirtyEditorInNovember(t);
  await page.goBack();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await dialog.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-11' && !document.querySelector('dialog'));
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await page.getByRole('heading', { name: 'November 2026' }).count(), 1);
});

test('bakåt i webbläsaren med osparad redigering: Lämna byter månad', async (t) => {
  const { page, editor } = await dirtyEditorInNovember(t);
  await page.goBack();
  await page.getByRole('dialog').getByRole('button', { name: 'Lämna' }).click();
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid');
  assert.equal(await editor.count(), 0);
});

test('bakåt med bara text i snabbinmatningen frågar inte och texten ligger kvar', async (t) => {
  const app = await open(t);
  const { page, quick } = app;
  await page.getByRole('button', { name: 'Föregående månad' }).click();
  await page.getByRole('heading', { name: 'November 2026' }).waitFor();
  await page.getByRole('form', { name: 'Ny tid' }).getByLabel('Timmar').fill('5');
  await page.goBack();
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '5');
});

/** Visar frågan "Det finns redan" för post 5 (2026-12-03, 7,5 h, '- a') med 1 h och 'b' i snabbinmatningen. */
async function duplicateShown(t, options = {}) {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a')], ...options });
  const { quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByLabel('Anteckningar').fill('b');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByText('Det finns redan 7,5 h').waitFor();
  return app;
}

test('lägg ihop efter att posten tagits bort sparar inget och behåller texten', async (t) => {
  const app = await duplicateShown(t);
  const { page, quick } = app;
  await rowFor(page, '2026-12-03').click();
  await page.getByRole('form', { name: 'Redigera tid' }).getByRole('button', { name: 'Ta bort' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ta bort' }).click();
  await page.getByText('Ingen tid i december 2026.').waitFor();
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Posten finns inte längre. Spara igen.' }).waitFor();
  assert.deepEqual(writes(app).map((r) => r.method), ['DELETE']);
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '1');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'b');
  assert.equal(await quick.getByText('Det finns redan').count(), 0);
  // Ett nytt försök sparar som en ny post.
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await rowFor(page, '2026-12-03').waitFor();
  assert.deepEqual(writes(app).at(-1).body, { date: '2026-12-03', project_id: 10, minutes: 60, notes: '- b' });
});

test('lägg ihop efter att posten redigerats använder dess nya värden', async (t) => {
  const app = await duplicateShown(t);
  const { page, quick } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('8');
  await editor.getByLabel('Anteckningar').fill('- ändrad');
  await editor.getByRole('button', { name: 'Spara' }).click();
  await rowFor(page, '8 h').waitFor();
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await rowFor(page, '9 h').waitFor();
  const patches = writes(app).filter((r) => r.method === 'PATCH');
  assert.equal(patches.length, 2);
  assert.match(patches[1].path, /id=eq\.5$/);
  assert.deepEqual(patches[1].body, { minutes: 540, notes: '- ändrad\n- b' });
});

test('lägg ihop som inte träffar någon post behåller texten', async (t) => {
  const app = await duplicateShown(t, { hooks: { patch: () => ({ json: [] }) } });
  const { quick } = app;
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await quick.getByRole('alert').filter({ hasText: 'Posten finns inte längre. Spara igen.' }).waitFor();
  assert.equal(writes(app).length, 1);
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '1');
  assert.equal(await quick.getByLabel('Anteckningar').inputValue(), 'b');
});

// ---- Fakturerad tid ----

test('tid: låst rad länkar till fakturan och kan inte redigeras', async (t) => {
  const app = await open(t, {
    entries: [
      entry(5, '2026-12-02', 450, '- utfärdad', 10, 3),
      entry(6, '2026-12-01', 60, '- utkast', 10, 4),
      entry(7, '2026-12-04', 120, '- betald', 10, 5),
      entry(8, '2026-12-03', 30, '- ej fakturerad'),
    ],
  });
  const { page } = app;
  const locked = page.locator('.zb-time__entry', { hasText: 'utfärdad' });
  assert.equal(await locked.getByRole('link', { name: 'Faktura 7' }).getAttribute('href'), '#/fakturor/3');
  assert.equal(await page.locator('.zb-time__entry', { hasText: 'betald' }).getByRole('link', { name: 'Faktura 6' }).getAttribute('href'), '#/fakturor/5');
  // Den låsta raden är ingen knapp: klick öppnar ingen redigering.
  assert.equal(await locked.getByRole('button').count(), 0);
  await locked.locator('.zb-time__row').click();
  assert.equal(await page.getByRole('form', { name: 'Redigera tid' }).count(), 0);

  // Utkastets rad länkar till utkastet och kan redigeras.
  const draftRow = page.locator('.zb-time__entry', { hasText: 'utkast' });
  assert.equal(await draftRow.getByRole('link', { name: 'Utkast' }).getAttribute('href'), '#/fakturor/4');
  await page.locator('.zb-time__entry', { hasText: 'ej fakturerad' }).getByText('Ej fakturerad', { exact: true }).waitFor();
  await draftRow.getByRole('button').click();
  await page.getByRole('form', { name: 'Redigera tid' }).getByLabel('Timmar').waitFor();
  await page.getByRole('form', { name: 'Redigera tid' }).getByRole('button', { name: 'Avbryt' }).click();

  await locked.getByRole('link', { name: 'Faktura 7' }).click();
  await page.waitForFunction(() => location.hash === '#/fakturor/3');
  assert.deepEqual(writes(app), []);
  assert.deepEqual(app.errors, []);
});

test('samma dag som fakturerad tid: bara Spara separat', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 450, '- a', 10, 3)] });
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByText('Det finns redan 7,5 h för Kund AB – Löpande 2026-12-03. Den är fakturerad och kan inte ändras.').waitFor();
  assert.equal(await quick.getByRole('button', { name: 'Lägg ihop' }).count(), 0);
  await quick.getByRole('button', { name: 'Spara separat' }).click();
  await rowFor(page, '1 h').waitFor();
  const [post, ...rest] = writes(app);
  assert.deepEqual(rest, []);
  assert.equal(post.method, 'POST');
  assert.deepEqual(app.errors, []);
});

test('lägg ihop hoppar över fakturerad tid och lägger ihop med den ofakturerade posten', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 60, '- a'), entry(6, '2026-12-03', 30, '- c', 10, 4), entry(7, '2026-12-03', 450, '- b', 10, 3)] });
  const { page, quick } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('1');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByText('Det finns redan 9 h för Kund AB – Löpande 2026-12-03.', { exact: true }).waitFor();
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await rowFor(page, '1,5 h').waitFor();
  const [patch, ...rest] = writes(app);
  assert.deepEqual(rest, []);
  // Den fakturerade posten har högst id; utkastets post (id 6) är den med högst id som får ändras.
  assert.match(patch.path, /^\/rest\/v1\/time_entries\?id=eq\.6$/);
  assert.deepEqual(patch.body, { minutes: 90, notes: '- c' });
  assert.deepEqual(app.errors, []);
});

test('lägg ihop när posten hunnit faktureras sparar inget och behåller texten', async (t) => {
  const app = await open(t, { entries: [entry(5, '2026-12-03', 60, '- a')] });
  const { quick, db } = app;
  await quick.getByLabel('Projekt').selectOption('10');
  await quick.getByLabel('Timmar').fill('2');
  await quick.getByRole('button', { name: 'Spara dag' }).click();
  await quick.getByRole('button', { name: 'Lägg ihop' }).waitFor();
  db.entries[0].invoice_id = 3;
  await quick.getByRole('button', { name: 'Lägg ihop' }).click();
  await quick.getByText('Posten har hunnit faktureras och kan inte ändras. Spara igen.').waitFor();
  assert.deepEqual(writes(app), []);
  assert.equal(await quick.getByLabel('Timmar').inputValue(), '2');
  assert.deepEqual(app.errors, []);
});

// ---- Utloggad mitt i arbetet ----

test('utloggad när en redigering sparas: inloggningen läggs över sidan, texten ligger kvar och nytt försök sparar', async (t) => {
  let expired = true;
  const app = await open(t, {
    entries: [entry(5, '2026-12-03', 450, '- a')],
    // Åtkomstnyckeln har gått ut och refresh token har dragits tillbaka (utloggad på en annan enhet).
    hooks: { patch: () => (expired ? { status: 401, json: { code: 'PGRST301', message: 'JWT expired' } } : null) },
    routes: [
      {
        method: 'POST', path: /^\/auth\/v1\/token\?grant_type=refresh_token$/,
        reply: () => ({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } }),
      },
      {
        method: 'POST', path: /^\/auth\/v1\/token\?grant_type=password$/,
        reply: () => {
          expired = false;
          return { json: { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, user: { id: TEST_SESSION.userId } } };
        },
      },
    ],
  });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  await editor.getByLabel('Anteckningar').fill('- ändrad');
  await editor.getByRole('button', { name: 'Spara' }).click();

  const overlay = page.getByRole('dialog', { name: 'Logga in' });
  await overlay.getByText('Du har loggats ut. Logga in igen för att fortsätta.').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('zb.session')), null);
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), '- ändrad');
  assert.equal(await page.getByRole('navigation').count(), 1);

  await overlay.getByLabel('E-post').fill('kund@example.com');
  await overlay.getByLabel('Lösenord').fill('hemligt');
  await overlay.getByRole('button', { name: 'Logga in' }).click();
  await overlay.waitFor({ state: 'detached' });
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  assert.equal(await editor.getByLabel('Anteckningar').inputValue(), '- ändrad');

  await editor.getByRole('button', { name: 'Spara' }).click();
  await rowFor(page, '9 h').waitFor();
  assert.equal(await editor.count(), 0);
  const patches = writes(app).filter((r) => r.method === 'PATCH');
  assert.equal(patches.length, 2);
  assert.equal(patches[1].headers.authorization, 'Bearer access-2');
  assert.deepEqual(patches[1].body, { date: '2026-12-03', project_id: 10, minutes: 540, notes: '- ändrad' });
  assert.deepEqual(app.errors, []);
});

test('utloggad utan osparad inmatning: efter inloggningen ritas sidan om', async (t) => {
  let expired = true;
  const app = await open(t, {
    routes: [
      { path: /^\/rest\/v1\/time_entries\?/, reply: () => (expired ? { status: 401, json: { code: 'PGRST301' } } : { json: [] }) },
      { method: 'POST', path: /^\/auth\/v1\/token\?grant_type=refresh_token$/, reply: () => ({ status: 401, json: { code: 'refresh_token_not_found' } }) },
      {
        method: 'POST', path: /^\/auth\/v1\/token\?grant_type=password$/,
        reply: () => {
          expired = false;
          return { json: { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, user: { id: TEST_SESSION.userId } } };
        },
      },
    ],
  });
  const { page } = app;
  const overlay = page.getByRole('dialog', { name: 'Logga in' });
  await overlay.waitFor();
  await overlay.getByLabel('E-post').fill('kund@example.com');
  await overlay.getByLabel('Lösenord').fill('hemligt');
  await overlay.getByRole('button', { name: 'Logga in' }).click();
  await overlay.waitFor({ state: 'detached' });
  await page.getByText('Ingen tid i december 2026.').waitFor();
  assert.equal(await page.getByText('Du har loggats ut').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('inloggningsrutan går inte att stänga med Esc, och inloggningen fungerar efteråt', async (t) => {
  let expired = true;
  const app = await open(t, {
    routes: [
      { path: /^\/rest\/v1\/time_entries\?/, reply: () => (expired ? { status: 401, json: { code: 'PGRST301' } } : { json: [] }) },
      { method: 'POST', path: /^\/auth\/v1\/token\?grant_type=refresh_token$/, reply: () => ({ status: 401, json: { code: 'refresh_token_not_found' } }) },
      {
        method: 'POST', path: /^\/auth\/v1\/token\?grant_type=password$/,
        reply: () => {
          expired = false;
          return { json: { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, user: { id: TEST_SESSION.userId } } };
        },
      },
    ],
  });
  const { page } = app;
  const overlay = page.getByRole('dialog', { name: 'Logga in' });
  await overlay.waitFor();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
  }
  assert.equal(await page.evaluate(() => document.querySelectorAll('dialog').length), 1);
  assert.equal(await page.evaluate(() => document.querySelector('dialog.zb-login-overlay')?.open), true);
  await overlay.getByLabel('E-post').fill('kund@example.com');
  await overlay.getByLabel('Lösenord').fill('hemligt');
  await overlay.getByRole('button', { name: 'Logga in' }).click();
  await overlay.waitFor({ state: 'detached' });
  await page.getByText('Ingen tid i december 2026.').waitFor();
  assert.equal(await page.evaluate(() => document.querySelectorAll('dialog').length), 0);
  assert.deepEqual(app.errors, []);
});

// ---- Filter i adressen: Visa ----

const showSelect = (page) => page.getByLabel('Visa', { exact: true });

test('tid: status=ofakturerad visar bara ofakturerade rader och väljaren står på Ofakturerad', async (t) => {
  const app = await open(t, {
    hash: '#/tid?m=2026-12&status=ofakturerad',
    entries: [
      entry(1, '2026-12-01', 450, '- ofakturerad måndag'),
      entry(2, '2026-12-02', 120, '- utfärdad', 10, 3),
      entry(3, '2026-12-03', 60, '- utkast', 10, 4),
      entry(4, '2026-12-03', 30, '- betald', 10, 5),
      entry(5, '2026-12-04', 90, '- ofakturerad fredag'),
      entry(6, '2026-11-30', 240, '- ofakturerad november'),
    ],
  });
  const { page } = app;
  assert.equal(await showSelect(page).inputValue(), 'ofakturerad');
  assert.deepEqual(await page.locator('.zb-time__row .zb-time__date').allTextContents(), ['2026-12-04', '2026-12-01']);
  // Månadssumman och veckosumman räknar bara det som visas.
  assert.equal(await page.locator('.zb-time__summary').innerText(), '9 h · 2 dagar · snitt 4,5 h/dag');
  assert.equal(await page.locator('.zb-time__weeksum').first().innerText(), '9 h');
  assert.equal(await page.locator('.zb-time__row--locked').count(), 0);
  assert.equal(await page.getByText('Faktura 7').count(), 0);
  // Ett ogiltigt värde betyder alla.
  await page.evaluate(() => { location.hash = '#/tid?m=2026-12&status=trasig'; });
  await page.locator('.zb-time__row').nth(4).waitFor();
  assert.equal(await showSelect(page).inputValue(), '');
  assert.deepEqual(app.errors, []);
});

test('tid: status=ofakturerad utan ofakturerade rader säger Ingen ofakturerad tid i månaden', async (t) => {
  const app = await open(t, {
    hash: '#/tid?m=2026-12&status=ofakturerad',
    entries: [entry(1, '2026-12-01', 450, '- utfärdad', 10, 3), entry(2, '2026-12-02', 60, '- utkast', 10, 4)],
  });
  const { page } = app;
  await page.getByText('Ingen ofakturerad tid i december 2026.').waitFor();
  assert.equal(await page.getByText('Ingen tid i december 2026.').count(), 0);
  // Utan filtret visas raderna.
  await showSelect(page).selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('.zb-time__row').length === 2);
  assert.equal(await page.getByText('Ingen ofakturerad tid i december 2026.').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('tid: byte av Visa uppdaterar adressen och månadsbyte behåller valet', async (t) => {
  const app = await open(t, {
    hash: '#/tid?m=2026-12',
    entries: [entry(1, '2026-12-01', 450), entry(2, '2026-12-02', 120, '', 10, 3), entry(3, '2026-11-20', 60)],
  });
  const { page } = app;
  assert.equal(await showSelect(page).inputValue(), '');
  assert.equal(await page.locator('.zb-time__row').count(), 2);
  await showSelect(page).selectOption('ofakturerad');
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-12&status=ofakturerad');
  await page.waitForFunction(() => document.querySelectorAll('.zb-time__row').length === 1);
  await page.getByLabel('Kund', { exact: true }).selectOption('1');
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-12&kund=1&status=ofakturerad');
  await page.getByRole('button', { name: 'Föregående månad' }).click();
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-11&kund=1&status=ofakturerad');
  await rowFor(page, '2026-11-20').waitFor();
  assert.equal(await showSelect(page).inputValue(), 'ofakturerad');
  await showSelect(page).selectOption('');
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-11&kund=1');
  assert.deepEqual(app.errors, []);
});

test('tid: byte av Visa frågar som ett månadsbyte när en rad har osparade ändringar', async (t) => {
  const app = await open(t, { hash: '#/tid?m=2026-12', entries: [entry(5, '2026-12-03', 450), entry(6, '2026-12-02', 120, '', 10, 3)] });
  const { page } = app;
  await rowFor(page, '2026-12-03').click();
  const editor = page.getByRole('form', { name: 'Redigera tid' });
  await editor.getByLabel('Timmar').fill('9');
  await showSelect(page).selectOption('ofakturerad');
  await page.getByRole('dialog').getByText('Raden du redigerar har ändringar som inte är sparade. Vill du slänga dem?').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Fortsätt redigera' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => location.hash), '#/tid?m=2026-12');
  await page.waitForFunction(() => document.querySelector('select[name="status"]').value === '');
  assert.equal(await editor.getByLabel('Timmar').inputValue(), '9');
  await showSelect(page).selectOption('ofakturerad');
  await page.getByRole('dialog').getByRole('button', { name: 'Släng ändringarna' }).click();
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-12&status=ofakturerad');
  await page.waitForFunction(() => document.querySelectorAll('.zb-time__row--locked').length === 0
    && document.querySelectorAll('.zb-time__row').length === 1);
  assert.deepEqual(writes(app), []);
});
