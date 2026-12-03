import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';

const NOW = '2026-12-03T10:00:00Z';
const CUSTOMER = { id: 1, name: 'Kund AB', hourly_rate_ore: 125000, payment_terms_days: 30, is_active: true };
const LOPANDE = { id: 10, customer_id: 1, name: 'Löpande', hourly_rate_ore: null, is_active: true };

function routesWith({ customers = [], projects = [], settings = [], post, patch, projectPost, projectPatch } = {}) {
  return [
    { path: /^\/rest\/v1\/customers\?select=/, reply: () => ({ json: customers }) },
    { path: /^\/rest\/v1\/projects\?select=/, reply: () => ({ json: projects }) },
    { path: /^\/rest\/v1\/company_settings/, reply: () => ({ json: settings }) },
    post && { method: 'POST', path: /^\/rest\/v1\/customers/, reply: post },
    projectPost && { method: 'POST', path: /^\/rest\/v1\/projects/, reply: projectPost },
    projectPatch && { method: 'PATCH', path: /^\/rest\/v1\/projects/, reply: projectPatch },
    patch && { method: 'PATCH', path: /^\/rest\/v1\/customers/, reply: patch },
  ].filter(Boolean);
}

async function open(t, options, extra = {}) {
  const app = await openApp({ hash: '#/kunder', now: NOW, routes: routesWith(options), ...extra });
  t.after(app.close);
  await app.page.getByRole('heading', { name: 'Kunder' }).waitFor();
  // Rubriken ritas före datat; formuläret för ny kund kommer när kunderna är hämtade.
  await app.page.locator('form.zb-customers__new').waitFor();
  return app;
}

const writes = (app) => app.requests.filter((r) => r.method !== 'GET');

test('skapa kund skickar öre och dagar', async (t) => {
  let created = false;
  const app = await open(t, {
    post: () => { created = true; return { status: 201, json: [CUSTOMER] }; },
  });
  app.requests.length = 0;
  const { page } = app;
  const form = page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  await form.getByLabel('Timpris (kr)').fill('1 250');
  await form.getByLabel('Betalvillkor (dagar)').fill('30');
  await form.getByRole('button', { name: 'Lägg till kund' }).click();
  await waitUntil(() => created);
  const [post] = writes(app);
  assert.equal(post.method, 'POST');
  assert.match(post.path, /^\/rest\/v1\/customers/);
  assert.deepEqual(post.body, {
    name: 'Kund AB', hourly_rate_ore: 125000, payment_terms_days: 30,
    org_number: null, vat_number: null, address: null, reference: null, email: null,
  });
  assert.deepEqual(app.errors, []);
});

async function waitUntil(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (fn()) return;
  }
  throw new Error('Väntade förgäves');
}

test('ny kund laddas om och visar Löpande', async (t) => {
  let created = false;
  const app = await openApp({
    hash: '#/kunder', now: NOW,
    routes: [
      { path: /^\/rest\/v1\/customers\?select=/, reply: () => ({ json: created ? [CUSTOMER] : [] }) },
      { path: /^\/rest\/v1\/projects\?select=/, reply: () => ({ json: created ? [LOPANDE] : [] }) },
      { method: 'POST', path: /^\/rest\/v1\/customers/, reply: () => { created = true; return { status: 201, json: [CUSTOMER] }; } },
    ],
  });
  t.after(app.close);
  const { page } = app;
  const form = page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  await form.getByLabel('Timpris (kr)').fill('1 250');
  await form.getByRole('button', { name: 'Lägg till kund' }).click();
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.waitFor();
  assert.equal(await card.getByLabel('Projekt', { exact: true }).inputValue(), 'Löpande');
  assert.equal(await card.getByLabel('Timpris (kr)').first().inputValue(), '1 250');
  assert.deepEqual(app.errors, []);
});

test('timpris förifylls från standardtimpriset', async (t) => {
  const app = await open(t, { settings: [{ default_hourly_rate_ore: 95000 }] });
  const form = app.page.locator('form', { hasText: 'Ny kund' });
  assert.equal(await form.getByLabel('Timpris (kr)').inputValue(), '950');
  assert.equal(await form.getByLabel('Betalvillkor (dagar)').inputValue(), '30');
});

test('utan standardtimpris är timpriset tomt', async (t) => {
  const app = await open(t, { settings: [] });
  const form = app.page.locator('form', { hasText: 'Ny kund' });
  assert.equal(await form.getByLabel('Timpris (kr)').inputValue(), '');
});

test('dubblettnamn visar databasens mening och behåller texten', async (t) => {
  const app = await open(t, {
    post: () => ({ status: 400, json: { code: 'ZB400', message: 'Det finns redan en kund som heter Kund AB.' } }),
  });
  const { page } = app;
  const form = page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  await form.getByLabel('Timpris (kr)').fill('1 250');
  await form.getByRole('button', { name: 'Lägg till kund' }).click();
  await form.getByRole('alert').filter({ hasText: 'Det finns redan en kund som heter Kund AB.' }).waitFor();
  assert.equal(await form.getByLabel('Namn').inputValue(), 'Kund AB');
  assert.equal(await form.getByLabel('Timpris (kr)').inputValue(), '1 250');
  assert.equal(await form.getByRole('button', { name: 'Lägg till kund' }).isDisabled(), false);
  assert.deepEqual(app.errors, []);
});

test('projekt utan eget pris visar Kundens pris', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER],
    projects: [LOPANDE, { id: 11, customer_id: 1, name: 'Förstudie', hourly_rate_ore: 150000, is_active: true }],
  });
  const card = app.page.getByRole('region', { name: 'Kund AB' });
  const rows = card.locator('form.zb-customers__project').filter({ has: app.page.getByLabel('Projekt', { exact: true }) });
  await rows.nth(1).waitFor(); // sidan ritas före datat: vänta tills båda projekten visas
  assert.equal(await rows.count(), 2);
  assert.equal(await rows.nth(0).locator('.zb-customers__price').innerText(), 'Kundens pris');
  assert.equal((await rows.nth(1).locator('.zb-customers__price').innerText()).replace(/\u00a0/g, ' '), '1 500,00 kr');
  assert.equal(await rows.nth(1).getByLabel('Timpris (kr)').inputValue(), '1 500');
});

test('ogiltigt pris skickas inte', async (t) => {
  const app = await open(t, {});
  const form = app.page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  for (const bad of ['tio', '0']) {
    await form.getByLabel('Timpris (kr)').fill(bad);
    await form.getByRole('button', { name: 'Lägg till kund' }).click();
    await form.getByRole('alert').filter({ hasText: 'Skriv timpriset i kronor, t.ex. 1 000.' }).waitFor();
  }
  assert.deepEqual(writes(app), []);
});

test('ogiltigt betalvillkor skickas inte', async (t) => {
  const app = await open(t, {});
  const form = app.page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  await form.getByLabel('Timpris (kr)').fill('1000');
  await form.getByLabel('Betalvillkor (dagar)').fill('30,5');
  await form.getByRole('button', { name: 'Lägg till kund' }).click();
  await form.getByRole('alert').filter({ hasText: 'Betalvillkoret måste vara ett heltal.' }).waitFor();
  assert.deepEqual(writes(app), []);
});

test('redigering skickar ändrade fält och inaktiva kunder ligger under Inaktiva', async (t) => {
  const old = { ...CUSTOMER, id: 2, name: 'Gamla Kund AB', is_active: false };
  const app = await open(t, {
    customers: [CUSTOMER, old],
    projects: [LOPANDE],
    patch: () => ({ json: [{ ...CUSTOMER, hourly_rate_ore: 130000 }] }),
  });
  const { page } = app;
  assert.equal(await page.getByRole('heading', { name: 'Inaktiva' }).count(), 1);
  const card = page.getByRole('region', { name: 'Kund AB', exact: true });
  await card.getByLabel('Timpris (kr)').first().fill('1 300');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await waitUntil(() => writes(app).length === 1);
  const [patch] = writes(app);
  assert.match(patch.path, /^\/rest\/v1\/customers\?id=eq\.1/);
  assert.deepEqual(patch.body, {
    name: 'Kund AB', hourly_rate_ore: 130000, payment_terms_days: 30, is_active: true,
    org_number: null, vat_number: null, address: null, reference: null, email: null,
  });
  assert.deepEqual(app.errors, []);
});

test('nytt projekt utan pris skickar null', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    projectPost: () => ({ status: 201, json: [{ id: 11, customer_id: 1, name: 'Förstudie', hourly_rate_ore: null, is_active: true }] }),
  });
  const { page } = app;
  const form = page.locator('form', { hasText: 'Nytt projekt' });
  await form.getByLabel('Nytt projekt').fill('Förstudie');
  await form.getByRole('button', { name: 'Lägg till projekt' }).click();
  await waitUntil(() => writes(app).length === 1);
  const [post] = writes(app);
  assert.match(post.path, /^\/rest\/v1\/projects/);
  assert.deepEqual(post.body, { customer_id: 1, name: 'Förstudie', hourly_rate_ore: null });
});

test('sparande av en rad tappar inte osparad text i andra rader', async (t) => {
  const other = { ...CUSTOMER, id: 2, name: 'Annan Kund AB' };
  const app = await open(t, {
    customers: [CUSTOMER, other],
    projects: [LOPANDE, { ...LOPANDE, id: 12, customer_id: 2 }],
    // Servern svarar med ett annat värde än det som skrevs, så att ett färdigt sparande går att se.
    patch: () => ({ json: [{ ...other, hourly_rate_ore: 145000 }] }),
    projectPatch: () => ({ json: [{ ...LOPANDE, id: 12, customer_id: 2, name: 'Löpande 2' }] }),
  });
  const { page } = app;
  const cardA = page.getByRole('region', { name: 'Kund AB', exact: true });
  const cardB = page.getByRole('region', { name: 'Annan Kund AB' });
  await cardA.getByLabel('Namn').first().fill('Halvskrivet namn');
  await cardA.getByLabel('Projekt', { exact: true }).fill('Halvskrivet projekt');
  // Spara en annan kund och ett annat projekt.
  await cardB.getByLabel('Timpris (kr)').first().fill('1 400');
  await cardB.getByRole('button', { name: 'Spara' }).first().click();
  // Väntar tills svaret är använt (fältet visar värdet från servern), inte bara tills anropet gått iväg.
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === '1 450'));
  await cardB.getByLabel('Projekt', { exact: true }).fill('Skrivet projekt');
  await cardB.getByRole('button', { name: 'Spara' }).nth(1).click();
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Löpande 2'));
  assert.equal(writes(app).length, 2);
  assert.equal(await cardA.getByLabel('Namn').first().inputValue(), 'Halvskrivet namn');
  assert.equal(await cardA.getByLabel('Projekt', { exact: true }).inputValue(), 'Halvskrivet projekt');
  assert.deepEqual(app.errors, []);
});

test('kund som görs inaktiv flyttas under Inaktiva', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    patch: () => ({ json: [{ ...CUSTOMER, is_active: false }] }),
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.getByLabel('Aktiv').first().uncheck();
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await page.getByRole('heading', { name: 'Inaktiva' }).waitFor();
  assert.deepEqual(app.errors, []);
});

// ---- Fakturauppgifter ----

const MISSING = 'Adress saknas – krävs för att fakturera';
const ADDRESS = 'Exempelgatan 1\n123 45 Exempelstad';

test('kund utan adress markeras', async (t) => {
  const withAddress = { ...CUSTOMER, id: 2, name: 'Annan Kund AB', address: ADDRESS };
  const blank = { ...CUSTOMER, id: 3, name: 'Tredje Kund AB', address: ' \n ' };
  const app = await open(t, {
    customers: [CUSTOMER, withAddress, blank],
    projects: [LOPANDE],
    patch: (req) => ({ json: [{ ...CUSTOMER, ...req.body }] }),
  });
  const { page } = app;
  const cardA = page.getByRole('region', { name: 'Kund AB', exact: true });
  const cardB = page.getByRole('region', { name: 'Annan Kund AB' });
  const cardC = page.getByRole('region', { name: 'Tredje Kund AB' });
  await cardA.getByText(MISSING).waitFor();
  await cardC.getByText(MISSING).waitFor();
  assert.equal(await cardB.getByText(MISSING).count(), 0);
  assert.equal(await cardB.getByLabel('Adress').inputValue(), ADDRESS);

  // Adressen sparas: markeringen försvinner.
  await cardA.getByLabel('Adress').fill(' Kundvägen 2 \n123 45 Exempelstad\n');
  await cardA.getByRole('button', { name: 'Spara' }).first().click();
  await cardA.getByText(MISSING).waitFor({ state: 'detached' });
  assert.equal(await cardA.getByLabel('Adress').inputValue(), 'Kundvägen 2\n123 45 Exempelstad');
  assert.deepEqual(app.errors, []);
});

test('fakturauppgifter på kunden sparas trimmade och tomma som null', async (t) => {
  const saved = { ...CUSTOMER, org_number: '000000-0000', vat_number: 'SE000000000001', address: ADDRESS, reference: 'Kund Kundsson', email: 'kund@example.com' };
  const app = await open(t, {
    customers: [saved], projects: [LOPANDE],
    patch: (req) => ({ json: [{ ...saved, ...req.body }] }),
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  assert.equal(await card.getByLabel('Organisationsnummer').inputValue(), '000000-0000');
  assert.equal(await card.getByLabel('Er referens').inputValue(), 'Kund Kundsson');
  await card.getByLabel('Organisationsnummer').fill(' 000000-0001 ');
  await card.getByLabel('Momsregistreringsnummer').fill('  ');
  await card.getByLabel('Adress').fill('\n Exempelgatan 1 \n 123 45 Exempelstad ');
  await card.getByLabel('Er referens').fill('');
  await card.getByLabel('E-post').fill(' kund@example.com ');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await waitUntil(() => writes(app).length === 1);
  const [patch] = writes(app);
  assert.deepEqual(patch.body, {
    name: 'Kund AB', hourly_rate_ore: 125000, payment_terms_days: 30, is_active: true,
    org_number: '000000-0001', vat_number: null, address: ADDRESS, reference: null, email: 'kund@example.com',
  });
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === '000000-0001'));
  assert.equal(await card.getByLabel('Momsregistreringsnummer').inputValue(), '');
  assert.deepEqual(app.errors, []);
});

test('ny kund kan få fakturauppgifter direkt', async (t) => {
  let created = false;
  const app = await open(t, {
    post: (req) => { created = true; return { status: 201, json: [{ ...CUSTOMER, ...req.body }] }; },
  });
  app.requests.length = 0;
  const form = app.page.locator('form', { hasText: 'Ny kund' });
  await form.getByLabel('Namn').fill('Kund AB');
  await form.getByLabel('Timpris (kr)').fill('1 250');
  await form.getByLabel('Adress').fill(' Exempelgatan 1\n123 45 Exempelstad ');
  await form.getByLabel('Er referens').fill(' Kund Kundsson ');
  await form.getByRole('button', { name: 'Lägg till kund' }).click();
  await waitUntil(() => created);
  const [post] = writes(app);
  assert.deepEqual(post.body, {
    name: 'Kund AB', hourly_rate_ore: 125000, payment_terms_days: 30,
    org_number: null, vat_number: null, address: ADDRESS, reference: 'Kund Kundsson', email: null,
  });
  // Formuläret töms för nästa kund.
  await app.page.getByRole('region', { name: 'Kund AB' }).waitFor();
  assert.equal(await form.getByLabel('Adress').inputValue(), '');
  assert.equal(await form.getByLabel('Er referens').inputValue(), '');
  assert.deepEqual(app.errors, []);
});

test('misslyckat sparande behåller fakturauppgifterna', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    patch: () => ({ status: 500, json: { message: 'x' } }),
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.getByLabel('Adress').fill('Exempelgatan 1');
  await card.getByLabel('E-post').fill('kund@example.com');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await card.getByRole('alert').filter({ hasText: 'Något gick fel. Försök igen.' }).waitFor();
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 1');
  assert.equal(await card.getByLabel('E-post').inputValue(), 'kund@example.com');
  await card.getByText(MISSING).waitFor(); // markeringen följer det som är sparat
});

// ---- Osparade ändringar ----

const LEAVE_QUESTION = 'Du har osparade ändringar. Lämna sidan ändå?';
const unloadBlocked = (page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});
const navLink = (page, name) => page.getByRole('navigation').getByRole('link', { name });

test('osparad adress frågar innan sidan lämnas, och Stanna behåller texten', async (t) => {
  const app = await open(t, { customers: [CUSTOMER], projects: [LOPANDE] });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  assert.equal(await unloadBlocked(page), false);
  await card.getByLabel('Adress').fill('Exempelgatan 1\n123 45 Exempelstad');
  assert.equal(await unloadBlocked(page), true);
  await navLink(page, 'Fakturor').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(LEAVE_QUESTION).waitFor();
  await dialog.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction(() => location.hash === '#/kunder' && !document.querySelector('dialog'));
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 1\n123 45 Exempelstad');
  assert.equal(await page.getByRole('heading', { name: 'Fakturor' }).count(), 0);
  assert.deepEqual(app.errors, []);
});

test('sparad kund lämnar sidan utan att fråga', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    patch: (req) => ({ json: [{ ...CUSTOMER, ...req.body }] }),
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.getByLabel('Adress').fill(' Exempelgatan 1 ');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await card.getByText(MISSING).waitFor({ state: 'detached' });
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 1');
  assert.equal(await unloadBlocked(page), false);
  await navLink(page, 'Fakturor').click();
  await page.getByRole('heading', { name: 'Fakturor' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('ny kund, nytt projekt, projektrader och Aktiv räknas som osparade ändringar', async (t) => {
  const app = await open(t, { customers: [CUSTOMER], projects: [LOPANDE], settings: [] });
  const { page } = app;
  const newCustomer = page.locator('form', { hasText: 'Ny kund' });
  const card = page.getByRole('region', { name: 'Kund AB' });
  const projectRow = card.locator('form.zb-customers__project').filter({ has: page.getByLabel('Projekt', { exact: true }) });
  const newProject = card.locator('form', { hasText: 'Nytt projekt' });
  const changes = [
    [newCustomer.getByLabel('Namn'), 'Kund AB', ''],
    [newCustomer.getByLabel('Timpris (kr)'), '1 000', ''],
    [newCustomer.getByLabel('Betalvillkor (dagar)'), '10', '30'],
    [newCustomer.getByLabel('Adress'), 'Exempelgatan 1', ''],
    [projectRow.getByLabel('Projekt', { exact: true }), 'Förvaltning', 'Löpande'],
    [projectRow.getByLabel('Timpris (kr)'), '1 500', ''],
    [newProject.getByLabel('Nytt projekt'), 'Förstudie', ''],
    [newProject.getByLabel('Timpris (kr)'), '900', ''],
    [card.getByLabel('Betalvillkor (dagar)'), '45', '30'],
    [card.getByLabel('E-post'), 'kund@example.com', ''],
  ];
  for (const [input, changed, original] of changes) {
    await input.fill(changed);
    assert.equal(await unloadBlocked(page), true, changed);
    await input.fill(original);
    assert.equal(await unloadBlocked(page), false, original);
  }
  for (const box of [card.getByLabel('Aktiv').first(), projectRow.getByLabel('Aktiv')]) {
    await box.uncheck();
    assert.equal(await unloadBlocked(page), true);
    await box.check();
    assert.equal(await unloadBlocked(page), false);
  }
  assert.deepEqual(app.errors, []);
});

test('text som skrivs medan kunden sparas ligger kvar och räknas som osparad', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    patch: async (req) => { await gate; return { json: [{ ...CUSTOMER, ...req.body }] }; },
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.getByLabel('Namn').fill(' Kund AB ');
  await card.getByLabel('Adress').fill(' Exempelgatan 1 ');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await waitUntil(() => writes(app).length === 1);
  // Medan sparandet pågår: ny text i ett annat fält och en ändring i ett fält som skickades.
  await card.getByLabel('Er referens').fill('Kund Kundsson');
  await card.getByLabel('Adress').fill('Exempelgatan 2');
  release();
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Kund AB'));
  await card.getByRole('button', { name: 'Spara' }).first().waitFor();
  assert.equal(await card.getByLabel('Namn').inputValue(), 'Kund AB');
  assert.equal(await card.getByLabel('Er referens').inputValue(), 'Kund Kundsson');
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 2');
  assert.equal(await unloadBlocked(page), true);
  assert.deepEqual(writes(app)[0].body.address, 'Exempelgatan 1');
  assert.deepEqual(app.errors, []);
});

test('kund eller projekt som inte finns längre: meddelandet visas och texten ligger kvar', async (t) => {
  const app = await open(t, {
    customers: [CUSTOMER], projects: [LOPANDE],
    patch: () => ({ json: [] }),
    projectPatch: () => ({ json: [] }),
  });
  const { page } = app;
  const card = page.getByRole('region', { name: 'Kund AB' });
  await card.getByLabel('Adress').fill('Exempelgatan 1');
  await card.getByRole('button', { name: 'Spara' }).first().click();
  await card.locator('form').first().getByRole('alert').filter({ hasText: 'Posten finns inte längre.' }).waitFor();
  assert.equal(await card.getByLabel('Adress').inputValue(), 'Exempelgatan 1');
  assert.equal(await unloadBlocked(page), true);

  const projectRow = card.locator('form.zb-customers__project').filter({ has: page.getByLabel('Projekt', { exact: true }) });
  await projectRow.getByLabel('Projekt', { exact: true }).fill('Förvaltning');
  await projectRow.getByRole('button', { name: 'Spara' }).click();
  await projectRow.getByRole('alert').filter({ hasText: 'Posten finns inte längre.' }).waitFor();
  assert.equal(await projectRow.getByLabel('Projekt', { exact: true }).inputValue(), 'Förvaltning');
  assert.deepEqual(app.errors, []);
});
