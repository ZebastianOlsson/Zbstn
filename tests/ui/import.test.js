import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';

const NOW = '2026-12-03T10:00:00Z';
const NETWORK = 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.';
const NO_RATE = 'Ange standardtimpriset under Inställningar innan en ny kund skapas.';
const EXEMPEL = { id: 2, name: 'Exempelbolaget AB', is_active: true };
const VILANDE = { id: 3, name: 'Vilande AB', is_active: false };
const ALFA = { id: 19, customer_id: 2, name: 'Alfaprojekt', is_active: true };
const EX_LOPANDE = { id: 20, customer_id: 2, name: 'Löpande', is_active: true };

// Påhittad dagbok: Kund AB finns inte bland kunderna. 2026-11-03 har fel, 2026-11-14 är en lördag,
// 2020-11-10 har fel årtal och 2026-11-02 står två gånger.
const DIARY = [
  'Kund AB Dagbok November (Ej Fakturerad)',
  '2026-11-02', '7h', '- genomgång av kravlista', '- byggde exportfunktion', '    - underpunkt med indrag', '',
  '2026-11-03', '7x', '- skrev tester', '',
  '2020-11-10', '4h', '- möte med beställaren', '',
  '2026-11-14', '2h', '- läste dokumentation', '',
  '2026-11-02', '1h', '- kort uppföljning', '',
  'Exempelbolaget AB Dagbok Oktober',
  '2026-10-05', '6h', '- workshop om rutiner',
].join('\n');

const KUND_SECTION = 'Kund AB · november 2026';
const EX_SECTION = 'Exempelbolaget AB · oktober 2026';

/**
 * Låtsad databas: kunder, projekt, tidposter (GET filtrerar på datum gte/lte/in) och import_diary.
 * rpc(req) kan returnera ett eget svar (eller kasta för nätfel).
 */
function fakeDb({ entries = [], customers = [EXEMPEL, VILANDE], projects = [ALFA, EX_LOPANDE], rpc } = {}) {
  const matching = (path) => {
    let rows = entries;
    for (const [key, value] of new URLSearchParams(path.split('?')[1])) {
      if (key !== 'date') continue;
      const op = value.slice(0, value.indexOf('.'));
      const arg = value.slice(value.indexOf('.') + 1);
      const list = op === 'in' ? arg.replace(/^\(|\)$/g, '').split(',') : [];
      rows = rows.filter((r) => (op === 'gte' ? r.date >= arg : op === 'lte' ? r.date <= arg : list.includes(r.date)));
    }
    return rows;
  };
  const routes = [
    { path: /^\/rest\/v1\/customers\?/, reply: () => ({ json: customers }) },
    { path: /^\/rest\/v1\/projects\?/, reply: () => ({ json: projects }) },
    { path: /^\/rest\/v1\/time_entries\?select=date,project_id&/, reply: (req) => ({ json: matching(req.path) }) },
    {
      method: 'POST', path: /^\/rest\/v1\/rpc\/import_diary$/, reply: async (req) => {
        const custom = await rpc?.(req);
        if (custom) return custom;
        const days = req.body.p_sections.flatMap((s) => s.days);
        return { json: { batch_id: 1, entry_count: days.length, total_minutes: days.reduce((a, d) => a + d.minutes, 0) } };
      },
    },
  ];
  return { routes };
}

async function open(t, options = {}) {
  const app = await openApp({ hash: '#/tid/import', now: NOW, routes: fakeDb(options).routes });
  t.after(app.close);
  await app.page.getByRole('heading', { name: 'Importera dagbok' }).waitFor();
  return app;
}

/** Klistrar in texten, klickar Förhandsgranska och väntar på förhandsgranskningen. */
async function preview(app, text = DIARY) {
  await app.page.getByLabel('Klistra in dagboken').fill(text);
  await app.page.getByRole('button', { name: 'Förhandsgranska' }).click();
  await app.page.getByRole('region', { name: 'Importera' }).waitFor();
}

const section = (page, name) => page.getByRole('region', { name });
const row = (page, date) => page.getByRole('row')
  .filter({ has: page.getByRole('checkbox', { name: `Ta med ${date}`, exact: true }) });
const tick = (page, date) => page.getByRole('checkbox', { name: `Ta med ${date}`, exact: true });
const importButton = (page) => page.getByRole('region', { name: 'Importera' }).getByRole('button');
const footer = (page) => page.getByRole('region', { name: 'Importera' });
const rpcCalls = (app) => app.requests.filter((r) => r.path === '/rest/v1/rpc/import_diary');

async function waitUntil(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (fn()) return;
  }
  throw new Error('Väntade förgäves');
}

test('förhandsgranskning visar dagar, flaggor och förval', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const kund = section(page, KUND_SECTION);
  assert.equal(await kund.locator('tbody tr').count(), 5);
  assert.equal(await section(page, EX_SECTION).locator('tbody tr').count(), 1);

  const deviating = row(page, '2020-11-10');
  const chip = deviating.getByText('Årtalet avviker');
  assert.equal(await chip.getAttribute('title'), 'Årtalet avviker från övriga datum i månaden');
  assert.match(await chip.getAttribute('class'), /zb-flag--warning/);
  assert.equal(await tick(page, '2020-11-10').isChecked(), true);
  assert.equal(await deviating.getByLabel('Datum').inputValue(), '2020-11-10');
  assert.equal(await deviating.getByLabel('Timmar').inputValue(), '4h');

  const weekend = row(page, '2026-11-14').getByText('Helg');
  assert.match(await weekend.getAttribute('class'), /zb-flag--info/);
  assert.equal(await tick(page, '2026-11-14').isChecked(), true);

  // Anteckningarna som punktlista med underpunkt.
  const notes = row(page, '2026-11-02').first().getByRole('listitem');
  assert.deepEqual(await notes.allInnerTexts().then((all) => all.map((s) => s.split('\n')[0])),
    ['genomgång av kravlista', 'byggde exportfunktion', 'underpunkt med indrag']);
  assert.equal(await row(page, '2026-11-02').first().locator('ul ul li').innerText(), 'underpunkt med indrag');

  // Känd kund: kunden och dess Löpande är förvalda, fast Alfaprojekt kommer först.
  const ex = section(page, EX_SECTION);
  assert.equal(await ex.getByLabel('Kund').inputValue(), '2');
  assert.equal(await ex.getByLabel('Projekt').inputValue(), '20');
  assert.deepEqual(await ex.getByLabel('Kund').locator('option').allInnerTexts(), ['Välj kund', 'Exempelbolaget AB']);

  assert.equal(await footer(page).getByText('4 av 6 dagar valda · 19 h').count(), 1);
  assert.equal(await importButton(page).innerText(), 'Importera 4 dagar');
  assert.equal(await importButton(page).isDisabled(), false);
  assert.deepEqual(app.errors, []);
});

test('dubblett är inte förkryssad', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const [first, second] = [row(page, '2026-11-02').nth(0), row(page, '2026-11-02').nth(1)];
  assert.equal(await first.getByText('Dubblett').count(), 0);
  assert.equal(await first.getByRole('checkbox').isChecked(), true);
  assert.equal(await second.getByText('Dubblett').getAttribute('title'), 'Datumet förekommer flera gånger i texten');
  assert.equal(await second.getByRole('checkbox').isChecked(), false);
  assert.equal(await second.getByRole('checkbox').isDisabled(), false);
  // Ägaren kan ta med den ändå.
  await second.getByRole('checkbox').check();
  await footer(page).getByText('5 av 6 dagar valda · 20 h').waitFor();
  assert.equal(await importButton(page).innerText(), 'Importera 5 dagar');
});

test('rad med fel kan inte kryssas och blockerar inte när den är urkryssad', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const bad = row(page, '2026-11-03');
  const chip = bad.getByText('Ogiltiga timmar');
  assert.equal(await chip.getAttribute('title'), 'Timmarna kunde inte tolkas');
  assert.match(await chip.getAttribute('class'), /zb-flag--error/);
  assert.equal(await tick(page, '2026-11-03').isChecked(), false);
  assert.equal(await tick(page, '2026-11-03').isDisabled(), true);
  assert.equal(await importButton(page).isDisabled(), false);
  assert.equal(await page.getByText('Rätta raderna med fel eller ta bort krysset.').count(), 0);
});

test('okänd kund ger Skapa kunden "Kund AB" som förval', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const kund = section(page, KUND_SECTION);
  const select = kund.getByLabel('Kund');
  assert.equal(await select.inputValue(), 'new');
  assert.equal(await select.locator('option:checked').innerText(), 'Skapa kunden "Kund AB"');
  // Inaktiva kunder går inte att välja.
  assert.deepEqual(await select.locator('option').allInnerTexts(), ['Välj kund', 'Skapa kunden "Kund AB"', 'Exempelbolaget AB']);
  assert.equal(await kund.getByLabel('Projekt').isDisabled(), true);
  assert.equal(await kund.getByLabel('Projekt').locator('option:checked').innerText(), 'Löpande (ny)');
});

test('import skickar rätt sektioner', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 4 dagar (19 h).' }).waitFor();
  const [call, ...rest] = rpcCalls(app);
  assert.deepEqual(rest, []);
  assert.equal(call.body.p_source_text, DIARY);
  assert.deepEqual(call.body.p_sections, [
    {
      project_id: null,
      new_customer_name: 'Kund AB',
      days: [
        { date: '2026-11-02', minutes: 420, notes: '- genomgång av kravlista\n- byggde exportfunktion\n  - underpunkt med indrag' },
        { date: '2020-11-10', minutes: 240, notes: '- möte med beställaren' },
        { date: '2026-11-14', minutes: 120, notes: '- läste dokumentation' },
      ],
    },
    { project_id: 20, new_customer_name: null, days: [{ date: '2026-10-05', minutes: 360, notes: '- workshop om rutiner' }] },
  ]);
});

test('redigerade timmar tar bort felflaggan', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const bad = row(page, '2026-11-03');
  await bad.getByLabel('Timmar').fill('7');
  await bad.getByLabel('Timmar').press('Tab');
  await bad.getByText('Ogiltiga timmar').waitFor({ state: 'detached' });
  assert.equal(await tick(page, '2026-11-03').isDisabled(), false);
  assert.equal(await tick(page, '2026-11-03').isChecked(), true);
  await footer(page).getByText('5 av 6 dagar valda · 26 h').waitFor();
  // Fokus ligger kvar i tabellen (raden ritas inte om).
  assert.equal(await page.evaluate(() => document.activeElement?.type), 'checkbox');

  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 5 dagar (26 h).' }).waitFor();
  const days = rpcCalls(app)[0].body.p_sections[0].days;
  assert.deepEqual(days[1], { date: '2026-11-03', minutes: 420, notes: '- skrev tester' });
});

test('dubbelklick på Importera skickar en gång', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = await open(t, { rpc: async () => { await gate; } });
  const { page } = app;
  await preview(app);
  await importButton(page).dblclick();
  await page.waitForFunction(() => document.querySelector('[aria-busy="true"]'));
  release();
  await page.getByRole('status').filter({ hasText: 'Importerade 4 dagar' }).waitFor();
  assert.equal(rpcCalls(app).length, 1);
});

test('befintlig tid hämtas för textens datum och ger Finns redan som inte är förkryssad', async (t) => {
  const app = await open(t, { entries: [{ date: '2026-10-05', project_id: 20 }, { date: '2026-11-02', project_id: 20 }] });
  const { page } = app;
  await preview(app);
  const lookup = app.requests.find((r) => r.path.startsWith('/rest/v1/time_entries'));
  assert.equal(lookup.path,
    '/rest/v1/time_entries?select=date,project_id&date=gte.2020-11-10&date=lte.2026-11-14&order=date,id&limit=1000&offset=0');
  const ex = row(page, '2026-10-05');
  assert.equal(await ex.getByText('Finns redan').getAttribute('title'), 'Det finns redan tid registrerad för datumet');
  assert.equal(await tick(page, '2026-10-05').isChecked(), false);
  // Ett annat projekt för samma datum räknas inte.
  assert.equal(await row(page, '2026-11-02').first().getByText('Finns redan').count(), 0);

  // Byte av projekt kör om kontrollen.
  await section(page, EX_SECTION).getByLabel('Projekt').selectOption('19');
  await ex.getByText('Finns redan').waitFor({ state: 'detached' });
  assert.equal(await tick(page, '2026-10-05').isChecked(), true);
});

test('månad utan kund och projekt spärrar importen och säger varför', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const ex = section(page, EX_SECTION);
  await ex.getByLabel('Kund').selectOption('');
  await footer(page).getByText('Välj kund och projekt för oktober 2026.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
  assert.equal(await ex.getByLabel('Projekt').isDisabled(), true);
  // En månad utan valda dagar behöver inget mål.
  await tick(page, '2026-10-05').uncheck();
  await footer(page).getByText('Välj kund och projekt').waitFor({ state: 'detached' });
  assert.equal(await importButton(page).isDisabled(), false);
  // Att välja kunden igen förväljer Löpande.
  await ex.getByLabel('Kund').selectOption('2');
  assert.equal(await ex.getByLabel('Projekt').inputValue(), '20');
});

test('utan valda dagar går det inte att importera', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app, 'Exempelbolaget AB Dagbok Oktober\n2026-10-05\n6h\n- workshop om rutiner');
  await tick(page, '2026-10-05').uncheck();
  await footer(page).getByText('Kryssa i minst en dag.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
  assert.equal(await importButton(page).innerText(), 'Importera 0 dagar');
});

test('misslyckad import behåller förhandsgranskning, ändringar och text och visar felet', async (t) => {
  let fail = { status: 400, json: { code: 'ZB400', message: NO_RATE } };
  const app = await open(t, { rpc: () => { if (fail === 'network') throw new Error('nere'); return fail; } });
  const { page } = app;
  await preview(app);
  await row(page, '2026-11-03').getByLabel('Timmar').fill('7');
  await row(page, '2026-11-03').getByLabel('Timmar').press('Enter');
  await tick(page, '2026-11-14').uncheck();
  await importButton(page).click();
  await footer(page).getByRole('alert').filter({ hasText: NO_RATE }).waitFor();
  assert.equal(await row(page, '2026-11-03').getByLabel('Timmar').inputValue(), '7');
  assert.equal(await tick(page, '2026-11-14').isChecked(), false);
  assert.equal(await page.getByLabel('Klistra in dagboken').inputValue(), DIARY);
  assert.equal(await importButton(page).isDisabled(), false);
  assert.equal(await importButton(page).innerText(), 'Importera 4 dagar');

  fail = 'network';
  await importButton(page).click();
  await footer(page).getByRole('alert').filter({ hasText: NETWORK }).waitFor();
  assert.equal(await importButton(page).isDisabled(), false);
  assert.equal(await row(page, '2026-11-03').getByLabel('Timmar').inputValue(), '7');

  fail = null;
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 4 dagar (24 h).' }).waitFor();
  assert.equal(rpcCalls(app).length, 3);
});

test('lyckad import tömmer sidan, länkar till månaden och frågar inte när sidan lämnas', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  await importButton(page).click();
  const done = page.getByRole('status').filter({ hasText: 'Importerade 4 dagar (19 h).' });
  await done.waitFor();
  const link = done.getByRole('link');
  assert.equal(await link.getAttribute('href'), '#/tid?m=2026-11');
  assert.equal(await link.innerText(), 'Visa november 2026 i Tid');
  assert.equal(await page.getByLabel('Klistra in dagboken').inputValue(), '');
  assert.equal(await page.getByRole('region', { name: 'Importera' }).count(), 0);
  await link.click();
  await page.waitForFunction(() => location.hash === '#/tid?m=2026-11');
  await page.getByRole('heading', { name: 'Tid', exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('Förhandsgranska igen frågar innan ändringar i förhandsgranskningen släpps', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  await row(page, '2026-11-03').getByLabel('Timmar').fill('7');
  await row(page, '2026-11-03').getByLabel('Timmar').press('Enter');
  await page.getByRole('button', { name: 'Förhandsgranska' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Behåll ändringarna' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await row(page, '2026-11-03').getByLabel('Timmar').inputValue(), '7');

  await page.getByRole('button', { name: 'Förhandsgranska' }).click();
  await dialog.getByRole('button', { name: 'Läs in på nytt' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('input[aria-label="Timmar"]')].some((i) => i.value === '7x'));
  assert.equal(await tick(page, '2026-11-03').isDisabled(), true);
});

test('Förhandsgranska utan ändringar läser in på nytt utan att fråga', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const text = DIARY.replace('2026-11-03\n7x', '2026-11-03\n7h');
  await page.getByLabel('Klistra in dagboken').fill(text);
  await footer(page).getByText('Texten har ändrats. Klicka på Förhandsgranska igen.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
  await page.getByRole('button', { name: 'Förhandsgranska' }).click();
  await page.waitForFunction(() => !document.querySelector('.zb-flag--error'));
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await tick(page, '2026-11-03').isChecked(), true);
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 5 dagar' }).waitFor();
  assert.equal(rpcCalls(app)[0].body.p_source_text, text);
});

test('text utan dagar ger ett meddelande och ingen förhandsgranskning', async (t) => {
  const app = await open(t);
  const { page } = app;
  await page.getByLabel('Klistra in dagboken').fill('Kund AB Dagbok November\nbara text');
  await page.getByRole('button', { name: 'Förhandsgranska' }).click();
  await page.getByRole('alert').filter({ hasText: 'Hittade inga dagar att importera.' }).waitFor();
  assert.equal(await page.getByRole('region', { name: 'Importera' }).count(), 0);
});

test('rubrikens status och rader som inte kunde tolkas står ovanför tabellen', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app, 'Exempelbolaget AB Dagbok Oktober (Fakturerad)\nlös rad före första datumet\n2026-10-05\n6h\n- workshop om rutiner'
    + '\nKund AB Dagbok December');
  await section(page, 'Kund AB · december').getByText('Inga dagar under den här rubriken.').waitFor();
  const ex = section(page, 'Exempelbolaget AB · oktober 2026');
  await ex.getByText('Rubriken säger fakturerad').waitFor();
  const issue = ex.getByRole('listitem').filter({ hasText: 'rad 2' });
  assert.match(await issue.innerText(), /Okänd rad\s*rad 2: lös rad före första datumet/);
});

test('ändrat datum utanför de hämtade datumen kontrolleras mot tidrapporten', async (t) => {
  const app = await open(t, { entries: [{ date: '2026-11-20', project_id: 20 }] });
  const { page } = app;
  await preview(app);
  const ex = row(page, '2026-10-05');
  await ex.getByLabel('Datum').fill('2026-11-20');
  await ex.getByLabel('Datum').press('Enter');
  await row(page, '2026-11-20').getByText('Finns redan').waitFor();
  assert.ok(app.requests.some((r) => r.path.includes('date=in.(2026-11-20)')));
  assert.equal(await tick(page, '2026-11-20').isChecked(), false);
});

test('datum som inte kunde kontrolleras kontrolleras vid import, och nya träffar stoppar importen', async (t) => {
  let down = true;
  const entries = [{ date: '2026-11-20', project_id: 20 }];
  const app = await openApp({
    hash: '#/tid/import', now: NOW,
    routes: [
      { path: /date=in\./, reply: () => { if (down) throw new Error('nere'); return { json: entries }; } },
      ...fakeDb({ entries }).routes,
    ],
  });
  t.after(app.close);
  const { page } = app;
  await page.getByRole('heading', { name: 'Importera dagbok' }).waitFor();
  await preview(app);
  const ex = row(page, '2026-10-05');
  await ex.getByLabel('Datum').fill('2026-11-20');
  await ex.getByLabel('Datum').press('Enter');
  // Svaret beräknas direkt när anropet registreras, alltså medan databasen fortfarande är nere.
  await waitUntil(() => app.requests.some((r) => r.path.includes('date=in.(2026-11-20)')));
  await tick(page, '2026-11-20').waitFor();
  assert.equal(await tick(page, '2026-11-20').isChecked(), true);
  down = false;
  await importButton(page).click();
  await footer(page).getByRole('alert')
    .filter({ hasText: 'Det finns redan tid för några av datumen. Kontrollera raderna och importera igen.' }).waitFor();
  await row(page, '2026-11-20').getByText('Finns redan').waitFor();
  assert.equal(await tick(page, '2026-11-20').isChecked(), false);
  assert.equal(rpcCalls(app).length, 0);
  assert.equal(await importButton(page).innerText(), 'Importera 3 dagar');
});

test('osparad text: menyn frågar, och Stanna behåller texten och förhandsgranskningen', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  await page.getByRole('link', { name: 'Kunder' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await dialog.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction(() => location.hash === '#/tid/import' && !document.querySelector('dialog'));
  assert.equal(await page.getByLabel('Klistra in dagboken').inputValue(), DIARY);
  assert.equal(await footer(page).count(), 1);
});

test('bara text i rutan räknas också som osparad', async (t) => {
  const app = await open(t);
  const { page } = app;
  await page.getByLabel('Klistra in dagboken').fill('2026-11-02\n7h');
  await page.getByRole('link', { name: 'Tid', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Lämna' }).click();
  await page.waitForFunction(() => location.hash === '#/tid');
  // Texten ligger kvar om ägaren kommer tillbaka.
  await page.getByRole('link', { name: 'Import' }).click();
  await page.getByRole('heading', { name: 'Importera dagbok' }).waitFor();
  assert.equal(await page.getByLabel('Klistra in dagboken').inputValue(), '2026-11-02\n7h');
});

test('nytt försök efter avbrutet svar skickar inte dagar som redan sparats', async (t) => {
  const entries = [];
  let attempt = 0;
  const app = await open(t, {
    entries,
    rpc: (req) => {
      attempt += 1;
      if (attempt === 1) {
        // Importen sparas, men svaret når aldrig fram.
        for (const s of req.body.p_sections) {
          if (s.project_id !== null) for (const d of s.days) entries.push({ date: d.date, project_id: s.project_id });
        }
        throw new Error('anslutningen bröts');
      }
      return null;
    },
  });
  const { page } = app;
  await preview(app, 'Exempelbolaget AB Dagbok Oktober\n2026-10-05\n6h\n- workshop om rutiner\n\n2026-10-06\n7,5h\n- uppföljning');
  await importButton(page).click();
  await footer(page).getByRole('alert').filter({ hasText: NETWORK }).waitFor();
  // En omvalidering före nytt försök (byte av projekt fram och tillbaka) ändrar inget i raderna.
  const ex = section(page, 'Exempelbolaget AB · oktober 2026');
  await ex.getByLabel('Projekt').selectOption('19');
  await ex.getByLabel('Projekt').selectOption('20');
  assert.equal(await tick(page, '2026-10-05').isChecked(), true);
  await importButton(page).click();
  await footer(page).getByRole('alert')
    .filter({ hasText: 'Det finns redan tid för några av datumen. Kontrollera raderna och importera igen.' }).waitFor();
  assert.equal(rpcCalls(app).length, 1);
  assert.equal(await row(page, '2026-10-05').getByText('Finns redan').count(), 1);
  assert.equal(await row(page, '2026-10-06').getByText('Finns redan').count(), 1);
  assert.equal(await tick(page, '2026-10-05').isChecked(), false);
  assert.equal(await importButton(page).isDisabled(), true);
  assert.equal(await importButton(page).innerText(), 'Importera 0 dagar');
});

test('nytt försök efter nätfel utan sparande skickar en gång till och lyckas', async (t) => {
  const entries = [{ date: '2026-10-07', project_id: 20 }];
  let attempt = 0;
  const app = await open(t, {
    entries,
    rpc: () => {
      attempt += 1;
      if (attempt === 1) throw new Error('nätet är nere');
      return null;
    },
  });
  const { page } = app;
  await preview(app, 'Exempelbolaget AB Dagbok Oktober\n2026-10-05\n6h\n- workshop\n\n2026-10-07\n2h\n- redan sparad');
  assert.equal(await tick(page, '2026-10-07').isChecked(), false);
  await importButton(page).click();
  await footer(page).getByRole('alert').filter({ hasText: NETWORK }).waitFor();
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 1 dag (6 h).' }).waitFor();
  const calls = rpcCalls(app);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, calls[0].body);
  // Allt hämtades på nytt före andra försöket.
  const lookups = app.requests.filter((r) => r.path.includes('date=gte.2026-10-05&date=lte.2026-10-07'));
  assert.equal(lookups.length, 2);
});

test('kryssad rad som får fel spärrar importen tills den kryssas ur', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const dup = row(page, '2026-11-02').nth(1);
  await dup.getByRole('checkbox').check();
  await dup.getByLabel('Timmar').fill('7x');
  await dup.getByLabel('Timmar').press('Enter');
  await footer(page).getByText('Rätta raderna med fel eller ta bort krysset.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
  assert.equal(await dup.getByRole('checkbox').isChecked(), true);
  assert.equal(await dup.getByRole('checkbox').isDisabled(), false);
  await dup.getByRole('checkbox').uncheck();
  await footer(page).getByText('Rätta raderna med fel').waitFor({ state: 'detached' });
  assert.equal(await importButton(page).isDisabled(), false);
  assert.equal(await dup.getByRole('checkbox').isDisabled(), true);
});

test('förvald rad som får fel spärrar, och rättad tas den med igen', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app);
  const weekend = row(page, '2026-11-14');
  await weekend.getByLabel('Timmar').fill('7x');
  await weekend.getByLabel('Timmar').press('Enter');
  await footer(page).getByText('Rätta raderna med fel eller ta bort krysset.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
  assert.equal(await tick(page, '2026-11-14').isChecked(), true);
  assert.equal(await importButton(page).innerText(), 'Importera 3 dagar');

  await weekend.getByLabel('Timmar').fill('3');
  await weekend.getByLabel('Timmar').press('Enter');
  await footer(page).getByText('Rätta raderna med fel').waitFor({ state: 'detached' });
  assert.equal(await tick(page, '2026-11-14').isChecked(), true);
  await footer(page).getByText('4 av 6 dagar valda · 20 h').waitFor();
  assert.equal(await importButton(page).isDisabled(), false);
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 4 dagar (20 h).' }).waitFor();
  assert.deepEqual(rpcCalls(app)[0].body.p_sections[0].days[2], { date: '2026-11-14', minutes: 180, notes: '- läste dokumentation' });
});

// Påhittade rader som kopierats från kalkylarket. Exempelbolaget AB finns, Kund AB finns inte.
const SHEET = [
  'Datum\tKund\tMånad\tTimmar\tAnteckningar\tStatus',
  '2026-10-05\tExempelbolaget AB\toktober\t6,0\t- workshop om rutiner\t',
  '2026-10-06\tExempelbolaget AB\toktober\t4\t"- gick igenom specifikationen\n  - underpunkt"\tFakturerad',
  '2026-11-02\tKund AB\tnovember\t7,5\t- genomgång av kravlista\t',
  '\t\t\t\t\t36',
].join('\n');

test('kalkylark: inklistrade rader visas per kund och månad och sparas', async (t) => {
  const app = await open(t);
  const { page } = app;
  await page.getByText('Du kan också klistra in rader från kalkylarket (Datum, Kund, Timmar, Anteckningar och Status).').waitFor();
  await preview(app, SHEET);
  assert.equal(await section(page, EX_SECTION).locator('tbody tr').count(), 2);
  assert.equal(await section(page, KUND_SECTION).locator('tbody tr').count(), 1);
  assert.equal(await row(page, '2026-11-02').getByLabel('Timmar').inputValue(), '7,5');
  assert.equal(await row(page, '2026-10-06').locator('ul ul li').innerText(), 'underpunkt');
  assert.equal(await section(page, EX_SECTION).getByLabel('Projekt').inputValue(), '20');

  await tick(page, '2026-10-06').check();
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 3 dagar (17,5 h).' }).waitFor();
  const [call, ...rest] = rpcCalls(app);
  assert.deepEqual(rest, []);
  assert.equal(call.body.p_source_text, SHEET);
  assert.deepEqual(call.body.p_sections, [
    {
      project_id: 20,
      new_customer_name: null,
      days: [
        { date: '2026-10-05', minutes: 360, notes: '- workshop om rutiner' },
        { date: '2026-10-06', minutes: 240, notes: '- gick igenom specifikationen\n  - underpunkt' },
      ],
    },
    { project_id: null, new_customer_name: 'Kund AB', days: [{ date: '2026-11-02', minutes: 450, notes: '- genomgång av kravlista' }] },
  ]);
});

test('kalkylark: dag som redan finns är urkryssad och märkt Finns redan', async (t) => {
  const app = await open(t, { entries: [{ date: '2026-10-05', project_id: 20 }] });
  const { page } = app;
  await preview(app, SHEET);
  assert.equal(await tick(page, '2026-10-05').isChecked(), false);
  await row(page, '2026-10-05').getByText('Finns redan').waitFor();
});

test('kalkylark: rad med status Fakturerad är urkryssad och märkt Fakturerad i arket', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app, SHEET);
  const chip = row(page, '2026-10-06').getByText('Fakturerad i arket');
  assert.equal(await chip.getAttribute('title'), 'Raden har status Fakturerad i kalkylarket');
  assert.match(await chip.getAttribute('class'), /zb-flag--warning/);
  assert.equal(await tick(page, '2026-10-06').isChecked(), false);
  assert.equal(await tick(page, '2026-10-05').isChecked(), true);
});

test('kalkylark: text som ändras efter förhandsgranskningen spärrar importen', async (t) => {
  const app = await open(t);
  const { page } = app;
  await preview(app, SHEET);
  await page.getByLabel('Klistra in dagboken').fill(`${SHEET}\n`);
  await page.getByText('Texten har ändrats. Klicka på Förhandsgranska igen.').waitFor();
  assert.equal(await importButton(page).isDisabled(), true);
});

test('kalkylark: samma text igen efter sparande ger Finns redan, även med annat projekt hos kunden', async (t) => {
  const customers = [EXEMPEL];
  const projects = [ALFA, EX_LOPANDE];
  const entries = [];
  const rpc = (req) => {
    for (const sec of req.body.p_sections) {
      let projectId = sec.project_id;
      if (projectId === null) {
        customers.push({ id: 4, name: sec.new_customer_name, is_active: true });
        projects.push({ id: 21, customer_id: 4, name: 'Löpande', is_active: true });
        projectId = 21;
      }
      for (const d of sec.days) entries.push({ date: d.date, project_id: projectId });
    }
    return null;
  };
  const sheet = [
    'Datum\tKund\tTimmar\tAnteckningar\tStatus',
    '2026-10-05\tExempelbolaget AB\t6,0\t- workshop om rutiner\t',
    '2026-10-06\tExempelbolaget AB\t4\t- gick igenom specifikationen\t',
    '2026-10-07\tKund AB\t7,5\t- genomgång av kravlista\t',
  ].join('\n');
  const app = await open(t, { customers, projects, entries, rpc });
  const { page } = app;
  await preview(app, sheet);
  await importButton(page).click();
  await page.getByRole('status').filter({ hasText: 'Importerade 3 dagar (17,5 h).' }).waitFor();

  await preview(app, sheet);
  for (const date of ['2026-10-05', '2026-10-06', '2026-10-07']) {
    await row(page, date).getByText('Finns redan').waitFor();
    assert.equal(await tick(page, date).isChecked(), false, date);
  }
  // Kunden som skapades av första importen matchas nu på namn.
  assert.equal(await section(page, 'Kund AB · oktober 2026').getByLabel('Kund').inputValue(), '4');

  await section(page, 'Exempelbolaget AB · oktober 2026').getByLabel('Projekt').selectOption('19');
  await row(page, '2026-10-05').getByText('Finns redan').waitFor();
  assert.equal(await tick(page, '2026-10-05').isChecked(), false);
  assert.equal(await tick(page, '2026-10-06').isChecked(), false);
});

test('kalkylark: saknad Status-kolumn visar ett meddelande, och med kolumnen gör det inte det', async (t) => {
  const NOTICE = 'Kolumnen Status saknades – kontrollera själv att ingen dag redan är fakturerad.';
  const app = await open(t);
  const { page } = app;
  await preview(app, 'Datum\tKund\tTimmar\tAnteckningar\n2026-10-05\tExempelbolaget AB\t6\t- a');
  await page.getByText(NOTICE).waitFor();
  await preview(app, '2026-10-05\tExempelbolaget AB\t6\t- a');
  await page.getByText(NOTICE).waitFor();
  await preview(app, SHEET);
  assert.equal(await page.getByText(NOTICE).count(), 0);
  await preview(app, '2026-10-05\tExempelbolaget AB\t6\t- a\t');
  assert.equal(await page.getByText(NOTICE).count(), 0);
});

test('kalkylark: bara rubrikrad ger ett eget felmeddelande', async (t) => {
  const app = await open(t);
  const { page } = app;
  await page.getByLabel('Klistra in dagboken').fill('Datum\tKund\tTimmar\tAnteckningar');
  await page.getByRole('button', { name: 'Förhandsgranska' }).click();
  await page.getByText('Inga rader med datum hittades i det inklistrade.').waitFor();
});
