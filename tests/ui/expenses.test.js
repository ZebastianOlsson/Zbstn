import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';
import { driveTree, FAKE_GOOGLE_TOKEN } from './google.js';

// Fredag 2026-12-05. Allt här är påhittat: arket, mappen och filerna finns inte.
const NOW = '2026-12-05T10:00:00Z';
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const FOLDER_ID = 'FoL_456-uvwFoL_456-uvw';
const SUB_ID = 'SuB_789-rstSuB_789-rst';
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning'];
const kr = (text) => text.replace(/([0-9]) ([0-9]{3})/g, '$1\u00a0$2'); // tusentalen skiljs med NBSP, före "kr" står vanligt blanksteg

/** Datum som talet Sheets ger med SERIAL_NUMBER. */
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
const line = (date, supplier, amount, rate, category = '', receipt = '', vat = '') =>
  [serial(date), supplier, amount, rate, vat, category, receipt, ''];

const file = (id, name, extra = {}) => ({
  id, name, mimeType: 'application/pdf', webViewLink: `https://drive.google.com/file/d/${id}/view`, ...extra,
});
const FOLDER = {
  [FOLDER_ID]: [
    file('FiL_001-aaaaaaaa', 'kvitto-skrivbord.pdf'),
    file('FiL_004-dddddddd', 'kvitto-pennor.pdf'),
    { id: SUB_ID, name: 'Fixade', mimeType: 'application/vnd.google-apps.folder' },
  ],
  [SUB_ID]: [
    file('FiL_002-bbbbbbbb', 'kvitto-kaffe.pdf'),
    file('FiL_003-cccccccc', 'kvitto-gammalt.pdf'),
  ],
};
const VALUES = [
  HEADER,
  line('2026-12-02', 'Leverantör AB', 1250, 25, 'Programvara', 'kvitto-skrivbord.pdf'),
  line('2026-12-03', 'Exempelbutiken', 99.99, 6, 'Övrigt', 'kvitto-kaffe.pdf'),
  line('2026-12-04', 'Kontorsbolaget', 400, 0, '', 'kvitto-pennor'),
  line('2026-12-04', 'Felbutiken', 300, 'abc', 'Övrigt', 'kvitto-pennor.pdf'), // rad 5: fel momssats
  line('2026-03-10', 'Marsleverantör', 500, 25, 'Programvara', ''), // rad 6: kvitto saknas
];

/** Öppnar #/kostnader med inställda länkar och, om connected, en giltig Drive-token. */
async function open(t, {
  hash = '#/kostnader', values = VALUES, settings = { google_sheet_id: SHEET_ID, receipts_folder_id: FOLDER_ID },
  connected = true, sheets, googleClientId, selectStatus = 200,
} = {}) {
  const app = await openApp({
    hash, now: NOW, googleClientId,
    google: { sheets: sheets ?? (() => ({ json: { values } })), drive: driveTree(FOLDER) },
    routes: [{
      path: /^\/rest\/v1\/company_settings\?select=google_sheet_id,receipts_folder_id$/,
      reply: () => (selectStatus === 200 ? { json: [settings] } : { status: selectStatus, json: { message: 'x' } }),
    }],
  });
  t.after(app.close);
  if (connected) {
    // Token läggs in av ett startskript och inte av evaluate: den första sidladdningen kan annars hinna läsa
    // tokenen och hämta arket innan omladdningen, och arket läses då två gånger.
    await app.page.context().addInitScript(([token, expiresAt]) => {
      if (sessionStorage.getItem('zb.seeded')) return;
      sessionStorage.setItem('zb.seeded', '1');
      sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt }));
    }, [FAKE_GOOGLE_TOKEN, new Date(NOW).getTime() + 3600_000]);
    await app.page.reload();
  }
  return app;
}

const sheetCalls = (app) => app.google.requests.filter((r) => r.host === 'sheets.googleapis.com');
const rowsOf = (page) => page.locator('table.zb-exp__main tbody tr');

test('kostnader: månadens rader, summering och kategorier stämmer med arket', async (t) => {
  const { page, errors } = await open(t);
  await page.getByRole('heading', { name: 'Kostnader', level: 1 }).waitFor();
  await page.getByText('3 kostnader').waitFor();
  const cards = await page.locator('.zb-exp__sum').evaluateAll((els) => els.map((e) => e.innerText));
  assert.deepEqual(cards.map((c) => c.replace(/[ \t\r\n]+/g, ' ').toLowerCase()), [
    kr('inkl. moms 1 749,99 kr'), kr('moms 255,66 kr'), kr('exkl. moms 1 494,33 kr'),
  ]);
  const cats = page.getByRole('region', { name: 'Per kategori' });
  const text = (await cats.innerText()).replace(/[ \t\r\n]+/g, ' ');
  assert.match(text, new RegExp(kr('Programvara 1 000,00 kr')));
  assert.match(text, new RegExp(kr('Övrigt 94,33 kr')));
  assert.match(text, new RegExp(kr('Utan kategori 400,00 kr')));
  // Senaste datum först; felraden (4 dec) står bland de andra raderna men räknas inte.
  assert.equal(await rowsOf(page).count(), 4);
  assert.match(await rowsOf(page).nth(0).innerText(), /2026-12-04/);
  assert.match(await rowsOf(page).nth(3).innerText(), /2026-12-02/);
  assert.deepEqual(errors, []);
});

test('kostnader: kvittolänk öppnar Drive i ny flik och visar mappen Fixade', async (t) => {
  const { page } = await open(t);
  await page.getByText('3 kostnader').waitFor();
  const link = rowsOf(page).filter({ hasText: 'Exempelbutiken' }).getByRole('link', { name: 'kvitto-kaffe.pdf' });
  assert.equal(await link.getAttribute('href'), 'https://drive.google.com/file/d/FiL_002-bbbbbbbb/view');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noopener');
  assert.match(await rowsOf(page).filter({ hasText: 'Exempelbutiken' }).innerText(), /kvitto-kaffe\.pdf \(Fixade\)/);
  // Ligger kvittot i själva mappen står ingen mapp.
  assert.doesNotMatch(await rowsOf(page).filter({ hasText: 'Leverantör AB' }).innerText(), /\(/);
});

test('kostnader: Att rätta listar felrad med radnummer och den ingår inte i summan', async (t) => {
  const { page } = await open(t);
  await page.getByText('3 kostnader').waitFor();
  const section = page.locator('#att-ratta');
  const text = (await section.innerText()).replace(/[ \t\r\n]+/g, ' ');
  assert.match(text, /Rad 5 Felbutiken Fel momssats/);
  assert.match(text, /Rad 6 Marsleverantör Kvitto saknas/);
  assert.equal(await section.getByText('Fel momssats').getAttribute('title'), 'Momssatsen ska vara 25, 12, 6 eller 0.');
  // Felraden är överstruken i tabellen, med etiketten, och summan är oförändrad.
  const row = rowsOf(page).filter({ hasText: 'Felbutiken' });
  assert.match(await row.innerText(), /Fel momssats/);
  assert.match(await row.locator('td .zb-exp__val').first().evaluate((td) => getComputedStyle(td).textDecorationLine), /line-through/);
  assert.match(await page.locator('.zb-exp__sum').nth(2).innerText(), new RegExp(kr('1 494,33 kr')));
});

test('kostnader: Att rätta saknas när allt är rätt', async (t) => {
  const { page } = await open(t, { values: [HEADER, line('2026-12-02', 'Leverantör AB', 1250, 25, 'Programvara', 'kvitto-skrivbord.pdf')] });
  await page.getByText('1 kostnad', { exact: true }).waitFor();
  assert.equal(await page.locator('#att-ratta').count(), 0);
});

test('kostnader: visa=att-ratta flyttar fokus till Att rätta', async (t) => {
  const { page } = await open(t, { hash: '#/kostnader?visa=att-ratta' });
  await page.locator('#att-ratta').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'att-ratta');
});

test('kostnader: Kvitton utan rad listar filer som ingen rad pekar på', async (t) => {
  const { page } = await open(t);
  await page.getByText('3 kostnader').waitFor();
  const section = page.getByRole('region', { name: 'Kvitton utan rad' });
  const link = section.getByRole('link', { name: 'kvitto-gammalt.pdf' });
  assert.equal(await link.getAttribute('href'), 'https://drive.google.com/file/d/FiL_003-cccccccc/view');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match((await section.innerText()).replace(/[ \t\r\n]+/g, ' '), /kvitto-gammalt\.pdf Fixade/);
  assert.equal(await section.getByRole('link').count(), 1);
});

test('kostnader: ar=2026 visar hela året och kategori=Programvara filtrerar', async (t) => {
  const year = await open(t, { hash: '#/kostnader?ar=2026' });
  await year.page.getByText('4 kostnader').waitFor();
  assert.match(await year.page.locator('.zb-exp__sum').nth(2).innerText(), new RegExp(kr('1 894,33 kr')));
  assert.equal(await rowsOf(year.page).count(), 5);

  const filtered = await open(t, { hash: '#/kostnader?ar=2026&kategori=Programvara' });
  await filtered.page.getByText('2 kostnader').waitFor();
  assert.match(await filtered.page.locator('.zb-exp__sum').nth(2).innerText(), new RegExp(kr('1 400,00 kr')));
  assert.equal(await rowsOf(filtered.page).count(), 2);
  // Kategorilänken i listan behåller perioden.
  const all = year.page.getByRole('region', { name: 'Per kategori' }).getByRole('link', { name: 'Övrigt' });
  assert.equal(await all.getAttribute('href'), '#/kostnader?ar=2026&kategori=%C3%96vrigt');
});

test('kostnader: perioden byts med väljarna och står i adressen', async (t) => {
  const { page } = await open(t);
  await page.getByText('3 kostnader').waitFor();
  await page.getByLabel('Månad').selectOption('03');
  await page.waitForURL(/#\/kostnader\?m=2026-03$/);
  await page.getByText('1 kostnad', { exact: true }).waitFor();
  await page.getByLabel('Månad').selectOption('');
  await page.waitForURL(/\?ar=2026$/);
  await page.getByText('4 kostnader').waitFor();
});

test('kostnader: ingen rad i perioden ger ett tomt läge', async (t) => {
  const { page } = await open(t, { hash: '#/kostnader?m=2026-11' });
  await page.getByText('Inga kostnader i november 2026.').waitFor();
});

test('kostnader: utan inställda länkar hänvisas till Inställningar', async (t) => {
  const { page } = await open(t, { settings: { google_sheet_id: null, receipts_folder_id: FOLDER_ID } });
  await page.getByText('Välj kalkylarket och kvittomappen i Inställningar.').waitFor();
  await page.locator('.zb-exp__body').getByRole('link', { name: 'Inställningar' }).click();
  await page.getByRole('heading', { name: 'Inställningar' }).waitFor();
});

test('kostnader: kolumnerna saknas i databasen räknas som inte inställda', async (t) => {
  const { page, google } = await open(t, { selectStatus: 400 });
  await page.getByText('Välj kalkylarket och kvittomappen i Inställningar.').waitFor();
  assert.deepEqual(google.requests.filter((r) => r.host.endsWith('googleapis.com')), []);
});

test('kostnader: Googles inloggning inte inställd får egen mening med länk till Inställningar', async (t) => {
  const { page } = await open(t, { googleClientId: '', connected: false });
  await page.getByText('Google-inloggningen är inte inställd än.').waitFor();
  assert.equal(await page.getByText('Välj kalkylarket och kvittomappen').count(), 0);
  await page.locator('.zb-exp__body').getByRole('link', { name: 'Se Inställningar' }).click();
  await page.getByRole('heading', { name: 'Inställningar' }).waitFor();
});

test('kostnader: saknad länk och oinställd inloggning ger meningen om länkarna', async (t) => {
  const { page } = await open(t, { googleClientId: '', connected: false, settings: { google_sheet_id: null, receipts_folder_id: null } });
  await page.getByText('Välj kalkylarket och kvittomappen i Inställningar.').waitFor();
});

test('kostnader: utan anslutning visas Anslut Drive, och efter anslutning visas raderna', async (t) => {
  const app = await open(t, { connected: false });
  const { page } = app;
  await page.getByText('Anslut Drive för att se kostnader.').waitFor();
  assert.deepEqual(sheetCalls(app), []);
  await page.getByRole('button', { name: 'Anslut Drive' }).click();
  await page.getByText('3 kostnader').waitFor();
  assert.equal(sheetCalls(app).length, 1);
});

test('kostnader: stängt Google-fönster visar felet och behåller knappen', async (t) => {
  const app = await open(t, { connected: false });
  app.google.token = 'popup_closed';
  await app.page.getByRole('button', { name: 'Anslut Drive' }).click();
  await app.page.getByText('Google-fönstret stängdes eller blockerades. Försök igen.').waitFor();
  assert.equal(await app.page.getByRole('button', { name: 'Anslut Drive' }).isEnabled(), true);
});

test('kostnader: 401 från Google visar Anslut Drive igen och inga gamla rader', async (t) => {
  let expired = false;
  const app = await open(t, { sheets: () => (expired ? { status: 401, json: { error: { message: 'x' } } } : { json: { values: VALUES } }) });
  const { page } = app;
  await page.getByText('3 kostnader').waitFor();
  expired = true;
  await page.getByRole('button', { name: 'Läs om från Drive' }).click();
  await page.getByText('Anslut Drive igen.').waitFor();
  assert.equal(await page.getByText('Leverantör AB').count(), 0);
  assert.equal(await page.getByText('3 kostnader').count(), 0);
  expired = false;
  await page.getByRole('button', { name: 'Anslut Drive' }).click();
  await page.getByText('3 kostnader').waitFor();
});

test('kostnader: andra fel visar meddelandet och Försök igen läser på nytt', async (t) => {
  let down = true;
  const app = await open(t, { sheets: () => (down ? { status: 500, json: {} } : { json: { values: VALUES } }) });
  const { page } = app;
  await page.getByText('Det gick inte att nå Google Drive.').waitFor();
  down = false;
  await page.getByRole('button', { name: 'Försök igen' }).click();
  await page.getByText('3 kostnader').waitFor();
});

test('kostnader: saknad rubrik Momssats namnges', async (t) => {
  const { page } = await open(t, { values: [['Datum', 'Leverantör', 'Belopp inkl. moms'], [serial('2026-12-02'), 'Leverantör AB', 100]] });
  await page.getByText('Fliken Kostnader saknar rubrikerna: Momssats.').waitFor();
});

test('kostnader: Läs om från Drive hämtar arket igen och visar det nya', async (t) => {
  let values = VALUES;
  const app = await open(t, { sheets: () => ({ json: { values } }) });
  await app.page.getByText('3 kostnader').waitFor();
  assert.equal(sheetCalls(app).length, 1);
  values = [...VALUES, line('2026-12-01', 'Nyleverantören', 100, 25, 'Övrigt', 'kvitto-skrivbord.pdf')];
  await app.page.getByRole('button', { name: 'Läs om från Drive' }).click();
  await app.page.getByText('4 kostnader').waitFor();
  await app.page.getByText('Nyleverantören').first().waitFor();
  assert.equal(sheetCalls(app).length, 2);
});

test('kostnader: ett oväntat fel vid omläsning visar fel och Försök igen i stället för att hänga', async (t) => {
  const fileNamedNull = { id: 'FiL_009-iiiiiiii', name: null, mimeType: 'application/pdf' }; // gör att kontrollerna kastar
  let broken = false;
  const app = await open(t);
  app.google.drive = (req) => {
    const answer = driveTree(FOLDER)(req);
    return broken ? { json: { files: [...answer.json.files, fileNamedNull] } } : answer;
  };
  await app.page.getByText('3 kostnader').waitFor();
  broken = true;
  await app.page.getByRole('button', { name: 'Läs om från Drive' }).click();
  await app.page.getByText('Något gick fel. Försök igen.').waitFor();
  assert.equal(await app.page.getByText('Hämtar kostnader från Drive…').count(), 0);
  assert.equal(await app.page.getByRole('button', { name: 'Läs om från Drive' }).isEnabled(), true);
  broken = false;
  await app.page.getByRole('button', { name: 'Försök igen' }).click();
  await app.page.getByText('3 kostnader').waitFor();
});

test('kostnader: rader som inte räknas i perioden sägs i summeringen och länkar till Att rätta', async (t) => {
  const { page } = await open(t);
  await page.getByText('3 kostnader').waitFor();
  const link = page.getByRole('link', { name: '1 rad räknas inte – se Att rätta' });
  await link.click();
  await page.waitForFunction(() => document.activeElement?.id === 'att-ratta');
  assert.match(page.url(), /#\/kostnader$/);
  // Raden med fel ligger i december, inte i mars: året har samma, men en period utan felrad har ingen rad.
  const march = await open(t, { hash: '#/kostnader?m=2026-03' });
  await march.page.getByText('1 kostnad', { exact: true }).waitFor();
  assert.equal(await march.page.getByText('räknas inte').count(), 0);
  const two = await open(t, { values: [...VALUES, line('2026-12-05', 'Felbutiken 2', 10, 'x', 'Övrigt', '')] });
  await two.page.getByRole('link', { name: '2 rader räknas inte – se Att rätta' }).waitFor();
});

test('kostnader: menylänken ligger efter Fakturor', async (t) => {
  const { page } = await open(t);
  const names = await page.locator('.zb-nav__link').allTextContents();
  assert.deepEqual(names, ['Översikt', 'Tidslinje', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Moms', 'Underlag', 'Kunder', 'Inställningar']);
  assert.equal(await page.getByRole('navigation').getByRole('link', { name: 'Kostnader' }).getAttribute('aria-current'), 'page');
});

test('kostnader: 390 px utan horisontell rullning', async (t) => {
  const long = 'Ett mycket långt leverantörsnamn Aktiebolag med tillägg';
  const { page } = await open(t, {
    hash: '#/kostnader?ar=2026',
    values: [...VALUES, line('2026-12-01', long, 12345.67, 25, 'En ganska lång kategori', 'ett-mycket-langt-kvittonamn-som-inte-finns-alls.pdf')],
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByText('5 kostnader').waitFor();
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(scroll <= client, `scrollWidth ${scroll} > clientWidth ${client}`);
  // Korten har etiketter från data-label.
  assert.equal(await rowsOf(page).first().locator('td[data-label="Datum"]').count(), 1);
});
