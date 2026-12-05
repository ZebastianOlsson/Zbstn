import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';

const NOW = '2026-12-03T10:00:00Z';
const NOW_S = Math.floor(Date.parse(NOW) / 1000);

async function waitFor(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const value = fn();
    if (value) return value;
  }
  throw new Error('Väntade förgäves');
}

test('utan session visas inloggningen och inga JS-fel', async (t) => {
  const app = await openApp({ session: false, now: NOW });
  t.after(app.close);
  const { page } = app;
  await page.getByRole('button', { name: 'Logga in' }).waitFor();
  assert.equal(await page.getByLabel('E-post').count(), 1);
  assert.equal(await page.getByLabel('Lösenord').count(), 1);
  assert.equal(await page.locator('nav').count(), 0);
  assert.equal(await page.getByText(/registrera|skapa konto/i).count(), 0);
  assert.deepEqual(app.errors, []);
  assert.deepEqual(app.requests, []);
});

test('inloggning sparar sessionen och visar sidan i adressen', async (t) => {
  const app = await openApp({
    session: false, hash: '#/tid', now: NOW,
    routes: [{
      method: 'POST', path: /^\/auth\/v1\/token\?grant_type=password$/,
      reply: () => ({ json: { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, expires_at: NOW_S + 3600, user: { id: 'user-1' } } }),
    }],
  });
  t.after(app.close);
  const { page } = app;
  await page.getByLabel('E-post').fill('kund@example.com');
  await page.getByLabel('Lösenord').fill('hemligt');
  await page.getByRole('button', { name: 'Logga in' }).click();

  await page.getByRole('navigation').locator('a[aria-current="page"]', { hasText: 'Tid' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid');
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('zb.session')));
  assert.deepEqual(stored, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: NOW_S + 3600, userId: 'user-1' });

  const login = app.requests.find((r) => r.path.startsWith('/auth/v1/token'));
  assert.deepEqual(login.body, { email: 'kund@example.com', password: 'hemligt' });
  assert.equal(login.headers.apikey, 'sb_publishable_test');
  assert.deepEqual(app.errors, []);
});

test('fel lösenord visar felet och behåller e-posten', async (t) => {
  const app = await openApp({
    session: false, now: NOW,
    routes: [{ method: 'POST', path: /^\/auth\/v1\/token/, reply: () => ({ status: 400, json: { code: 'invalid_credentials', msg: 'Invalid login credentials' } }) }],
  });
  t.after(app.close);
  const { page } = app;
  await page.getByLabel('E-post').fill('kund@example.com');
  await page.getByLabel('Lösenord').fill('fel');
  await page.getByRole('button', { name: 'Logga in' }).click();
  await page.getByRole('alert').filter({ hasText: 'Fel e-post eller lösenord.' }).waitFor();
  assert.equal(await page.getByLabel('E-post').inputValue(), 'kund@example.com');
  assert.equal(await page.getByRole('button', { name: 'Logga in' }).isDisabled(), false);
  assert.deepEqual(app.errors, []);
});

test('navigeringen har Tid, Import, Kunder och Inställningar', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  assert.equal(await nav.locator('.zb-lockup').count(), 1);
  const links = await nav.getByRole('link').allTextContents();
  for (const name of ['Tid', 'Import', 'Kunder', 'Inställningar']) assert.ok(links.includes(name), name);
  assert.equal(await nav.getByRole('button', { name: 'Logga ut' }).count(), 1);

  await nav.getByRole('link', { name: 'Import' }).click();
  await nav.locator('a[aria-current="page"]', { hasText: 'Import' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tid/import');
  await page.getByRole('heading', { name: 'Importera dagbok' }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Tid', exact: true }).getAttribute('aria-current'), null);
  assert.deepEqual(app.errors, []);
});

test('okänd adress visar Sidan finns inte.', async (t) => {
  const app = await openApp({ hash: '#/finns-inte', now: NOW });
  t.after(app.close);
  await app.page.getByText('Sidan finns inte.').waitFor();
  assert.deepEqual(app.errors, []);
});

test('Logga ut visar inloggningen och raderar sessionen', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  await page.getByRole('button', { name: 'Logga ut' }).click();
  await page.getByRole('button', { name: 'Logga in' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('zb.session')), null);
  const logout = await waitFor(() => app.requests.find((r) => r.path.startsWith('/auth/v1/logout')));
  assert.equal(logout.path, '/auth/v1/logout?scope=local');
  assert.equal(logout.headers.authorization, 'Bearer test-access');
  assert.deepEqual(app.errors, []);
});

test('Logga ut tar bort och återkallar Drive-token', async (t) => {
  const app = await openApp({ now: NOW, hash: '#/installningar' });
  t.after(app.close);
  const { page } = app;
  const drive = page.getByRole('region', { name: 'Google Drive' });
  await drive.getByRole('button', { name: 'Anslut Drive' }).click();
  await drive.getByText('Drive är ansluten').waitFor();
  assert.notEqual(await page.evaluate(() => sessionStorage.getItem('zb.google')), null);
  await page.getByRole('button', { name: 'Logga ut' }).click();
  await page.getByRole('button', { name: 'Logga in' }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zb.google')), null);
  const revoke = await waitFor(() => app.google.requests.find((r) => r.host === 'oauth2.googleapis.com'));
  assert.equal(new URL(revoke.url).searchParams.get('token'), 'test-google-token');
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: navigeringen ligger längst ned', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();

  const desktop = await nav.boundingBox();
  assert.equal(desktop.x, 0);
  assert.equal(desktop.y, 0);
  assert.ok(desktop.height >= 800 - 1, `höjd ${desktop.height}`);
  assert.ok(desktop.width < 400, `bredd ${desktop.width}`);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await nav.boundingBox();
  assert.equal(mobile.x, 0);
  assert.equal(Math.round(mobile.y + mobile.height), 844);
  assert.equal(Math.round(mobile.width), 390);
  assert.ok(mobile.height < 120, `höjd ${mobile.height}`);
  const main = await page.locator('main').boundingBox();
  assert.ok(main.y < mobile.y, 'innehållet ligger ovanför listen');
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: alla länkar och Logga ut får plats i 390 px, och Logga ut syns även när det är trångt', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const boxes = async () => page.evaluate(() => [...document.querySelectorAll('.zb-nav__brand, .zb-nav__link, .zb-nav__logout')]
    .map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent.trim(), left: r.left, right: r.right }; }));
  for (const box of await boxes()) {
    assert.ok(box.left >= 0 && box.right <= 390 + 0.5, `${box.text}: ${box.left}–${box.right}`);
  }
  assert.equal(await page.evaluate(() => document.querySelector('.zb-nav').scrollWidth), 390);

  // Smalare än så: länkarna kan rullas i sidled, men Logga ut ligger kvar synlig och går att klicka på.
  await page.setViewportSize({ width: 320, height: 700 });
  const logout = (await boxes()).find((b) => b.text === 'Logga ut');
  assert.ok(logout.left >= 0 && logout.right <= 320 + 0.5, `Logga ut: ${logout.left}–${logout.right}`);
  await nav.getByRole('button', { name: 'Logga ut' }).click({ trial: true });
  assert.deepEqual(app.errors, []);
});
