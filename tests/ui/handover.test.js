import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';
import { driveTree, FAKE_GOOGLE_TOKEN } from './google.js';

// Måndag 2026-12-07. Allt här är påhittat: bolaget, arket, mapparna och fakturorna finns inte.
const NOW = '2026-12-07T10:00:00Z';
const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const RECEIPTS_ID = 'FoL_456-uvwFoL_456-uvw';
const PARENT = { id: 'Fold3r_Id-0123456789', name: 'Till konsulten' };
const API_KEY = `AIza${'x'.repeat(35)}`;
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning', 'Utländskt köp'];
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
const COSTS = [HEADER,
  [serial('2026-11-20'), 'Leverantör AB', 1250, 25, '', 'Programvara', 'kvitto-1', '', ''],
  [serial('2026-12-02'), 'Felbutiken', 300, 'abc', '', '', 'kvitto-1', '', '']];
const invoice = (id, date, ex) => ({
  id, number: id, status: 'issued', invoice_date: date, due_date: '2027-01-15', paid_date: null, refunded_date: null, customer_name: 'Kund AB',
  period_from: date, period_to: date, amount_ex_vat_ore: ex, vat_ore: ex / 4, rounding_ore: 0, total_ore: ex * 1.25,
  is_credit_note: false, is_credited: false, credits_number: null, original_paid: false, pdf_path: `u/faktura-${id}.pdf`,
});
const INVOICES = [invoice(1, '2026-11-30', 1000000), invoice(2, '2026-12-05', 400000)];

async function open(t, { connected = true, apiKey = API_KEY, fiscal = ['2026-11-10', '2027-02-28'], upload, storage = {}, width, invoicesFail = false } = {}) {
  const tree = driveTree({ [RECEIPTS_ID]: [{ id: 'kvitto-0000001', name: 'kvitto-1.pdf', mimeType: 'application/pdf', webViewLink: 'https://drive.example.com/1' }] });
  let folders = 0;
  const settings = {
    name: 'Exempelbolaget AB', org_number: '000000-0000', google_sheet_id: SHEET_ID, receipts_folder_id: RECEIPTS_ID,
    google_api_key: apiKey, first_fiscal_year_start: fiscal?.[0] ?? null, first_fiscal_year_end: fiscal?.[1] ?? null,
  };
  const state = { invoicesFail };
  const app = await openApp({
    hash: '#/underlag', now: NOW, storage,
    google: {
      sheets: () => ({ json: { values: COSTS } }), picker: PARENT, upload,
      drive: (req) => (req.method === 'POST' ? { json: { id: `NyMapp_Id-000000000${++folders}` } } : tree(req)),
    },
    routes: [
      { path: /^\/rest\/v1\/invoice_list\?/, reply: (req) => {
        if (state.invoicesFail) return { status: 500, json: {} };
        const id = /[?&]id=eq\.(\d+)/.exec(req.path)?.[1];
        return { json: id ? INVOICES.filter((i) => i.id === Number(id)) : /offset=[1-9]/.test(req.path) ? [] : INVOICES };
      } },
      { path: /^\/rest\/v1\/company_settings\?/, reply: () => ({ json: [settings] }) },
      { method: 'POST', path: /^\/storage\/v1\/object\/sign\//, reply: () => ({ json: { signedURL: '/object/sign/fakturor/x.pdf?token=t' } }) },
      { path: /^\/storage\/v1\/object\/sign\//, reply: () => ({ json: '%PDF-' }) },
    ],
  });
  t.after(app.close);
  if (width) await app.page.setViewportSize({ width, height: 844 });
  if (connected) {
    await app.page.context().addInitScript(([token, expiresAt]) => {
      if (sessionStorage.getItem('zb.seeded')) return;
      sessionStorage.setItem('zb.seeded', '1');
      sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt }));
    }, [FAKE_GOOGLE_TOKEN, new Date(NOW).getTime() + 3600_000]);
    await app.page.reload();
  }
  await app.page.locator('.zb-handover[data-state]:not([data-state="loading"])').waitFor();
  return { ...app, state };
}

const clean = (s) => s.replace(/\s+/g, ' ').trim();
const amount = async (page, label) => clean(await page.locator('.zb-handover__sum', { hasText: label }).locator('dd').innerText());
const create = (page) => page.getByRole('button', { name: 'Skapa underlag i Drive' });
const uploads = (google) => google.requests.filter((r) => r.path.startsWith('/upload/')).map((r) => {
  const text = r.bytes.toString('latin1');
  return [/"parents":\["([^"]+)"\]/.exec(text)[1], /"name":"([^"]+)"/.exec(text)[1]];
});
const newFolders = (google) => google.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/drive/v3/files')).map((r) => JSON.parse(r.bytes));

test('underlag: visar räkenskapsårets siffror och det som ska kontrolleras', async (t) => {
  const { page, errors } = await open(t);
  assert.equal(await page.getByLabel('Period', { exact: true }).locator('option:checked').innerText(), '2026-11-10 – 2027-02-28');
  assert.equal(await amount(page, 'Fakturerat'), '14 000,00 kr');
  assert.equal(await amount(page, 'Kostnader'), '1 000,00 kr');
  assert.equal(await amount(page, 'Resultat'), '13 000,00 kr');
  assert.equal(await amount(page, 'Moms att betala'), '3 250,00 kr');
  const checks = page.locator('.zb-handover__checks');
  assert.match(await checks.innerText(), /1 kostnadsrad räknas inte/);
  assert.match(await checks.innerText(), /Perioden är inte slut än/);
  assert.deepEqual(errors, []);
});

test('underlag: egen period räknar om, och fel datum stoppar', async (t) => {
  const { page } = await open(t);
  await page.getByLabel('Period', { exact: true }).selectOption({ label: 'Egen period' });
  await page.getByLabel('Från').fill('2026-12-01');
  await page.getByLabel('Till', { exact: true }).fill('2026-12-31');
  assert.equal(await amount(page, 'Fakturerat'), '4 000,00 kr');
  assert.equal(await amount(page, 'Kostnader'), '0,00 kr');
  await page.getByLabel('Till', { exact: true }).fill('2026-11-01');
  await page.getByText('Välj ett slut som inte ligger före starten.').waitFor();
  assert.equal(await create(page).count(), 0);
});

test('underlag: väljer mapp, sparar allt i en ny mapp och länkar dit', async (t) => {
  const { page, google, errors } = await open(t);
  await page.getByRole('button', { name: 'Välj mapp' }).click();
  await page.getByRole('link', { name: 'Till konsulten' }).waitFor();
  await create(page).click();
  const link = page.getByRole('link', { name: 'Öppna mappen i Drive' });
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), 'https://drive.google.com/drive/folders/NyMapp_Id-0000000001');
  const folders = newFolders(google);
  assert.deepEqual(folders.map((f) => f.parents[0]), [PARENT.id, 'NyMapp_Id-0000000001']);
  assert.match(folders[0].name, /^Underlag 2026-11-10 – 2027-02-28 \(skapat 2026-12-07 11\.00\)$/);
  assert.deepEqual(uploads(google).map(([, name]) => name),
    ['Sammanfattning.pdf', 'Fakturor.csv', 'Kostnader.csv', 'Moms.csv', 'Faktura-1.pdf', 'Faktura-2.pdf']);
  assert.ok(uploads(google).slice(4).every(([parent]) => parent === 'NyMapp_Id-0000000002'));
  await page.reload(); // mappen är ihågkommen
  await page.getByRole('link', { name: 'Till konsulten' }).waitFor();
  assert.deepEqual(errors, []);
});

test('underlag: ett avbrott halvvägs säger vilken mapp som inte är komplett', async (t) => {
  let n = 0;
  const { page } = await open(t, {
    storage: { 'zb.handoverFolder': JSON.stringify(PARENT) },
    upload: () => (++n > 2 ? { status: 500, json: {} } : { json: { id: 'F1le_Id-0123456789' } }),
  });
  await create(page).click();
  const alert = page.locator('.zb-error');
  await alert.waitFor();
  assert.match(await alert.innerText(), /Underlaget blev inte komplett: 2 av 6 filer sparades\. Det gick inte att nå Google Drive\./);
  assert.equal(await alert.getByRole('link', { name: 'Öppna den ofullständiga mappen' }).getAttribute('href'),
    'https://drive.google.com/drive/folders/NyMapp_Id-0000000001');
  assert.equal(await page.getByRole('link', { name: 'Öppna mappen i Drive' }).count(), 0);
  assert.ok(await create(page).isEnabled());
});

test('underlag: utan vald mapp går det inte att skapa', async (t) => {
  const { page, google } = await open(t);
  assert.ok(await create(page).isDisabled());
  assert.deepEqual(newFolders(google), []);
});

test('underlag: utan API-nyckel länkas till Inställningar', async (t) => {
  const { page } = await open(t, { apiKey: null });
  await page.getByText('API-nyckeln för mappväljaren saknas').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Välj mapp' }).count(), 0);
});

test('underlag: utan anslutning finns Anslut Drive, och efter den visas siffrorna', async (t) => {
  const { page } = await open(t, { connected: false });
  assert.equal(await create(page).count(), 0);
  await page.getByRole('button', { name: 'Anslut Drive' }).click();
  await create(page).waitFor();
});

test('underlag: fakturorna gick inte att hämta, och Försök igen fungerar', async (t) => {
  const { page, state } = await open(t, { invoicesFail: true });
  state.invoicesFail = false;
  await page.getByRole('button', { name: 'Försök igen' }).click();
  await create(page).waitFor();
});

test('underlag: kalenderår utan inställt räkenskapsår, och ingen sidledes rullning i mobilen', async (t) => {
  const { page } = await open(t, { fiscal: null, width: 390 });
  assert.equal(await page.getByLabel('Period', { exact: true }).locator('option:checked').innerText(), '2026');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole('button', { name: 'Mer' }).click();
  assert.equal(await page.getByRole('link', { name: 'Underlag', exact: true }).getAttribute('aria-current'), 'page');
});
