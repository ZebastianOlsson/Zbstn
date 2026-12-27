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

/**
 * Ändrar fönstret och väntar tills appen har flyttat valen under Mer: det sker i en matchMedia-händelse som kommer
 * efter att storleken ändrats, och en Mer som öppnas före den stängs av händelsen.
 */
async function narrow(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.locator('#zb-nav-more li').first().waitFor({ state: 'attached' });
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

  await narrow(page, 390, 844);
  const mobile = await nav.boundingBox();
  assert.equal(mobile.x, 0);
  assert.equal(Math.round(mobile.y + mobile.height), 844);
  assert.equal(Math.round(mobile.width), 390);
  assert.ok(mobile.height < 120, `höjd ${mobile.height}`);
  const main = await page.locator('main').boundingBox();
  assert.ok(main.y < mobile.y, 'innehållet ligger ovanför listen');
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: fyra val och Mer syns, resten ligger under Mer', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await narrow(page, 390, 844);
  const visible = async (name) => nav.getByRole(name === 'Logga ut' || name === 'Mer' ? 'button' : 'link', { name, exact: true }).isVisible();
  for (const name of ['Översikt', 'Tid', 'Fakturor', 'Kostnader', 'Mer']) assert.ok(await visible(name), name);
  for (const name of ['Import', 'Kunder', 'Inställningar', 'Logga ut']) assert.ok(!(await visible(name)), `${name} ska vara dold`);
  const boxes = await page.evaluate(() => [...document.querySelectorAll('.zb-nav__link, .zb-nav__morebtn')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent.trim(), left: r.left, right: r.right }; }));
  for (const box of boxes) assert.ok(box.left >= 0 && box.right <= 390.5, `${box.text}: ${box.left}–${box.right}`);

  const mer = nav.getByRole('button', { name: 'Mer' });
  assert.equal(await mer.getAttribute('aria-expanded'), 'false');
  await mer.click();
  assert.equal(await mer.getAttribute('aria-expanded'), 'true');
  for (const name of ['Import', 'Kunder', 'Inställningar', 'Logga ut']) assert.ok(await visible(name), name);
  // Listan ligger ovanför knappen och inom skärmen.
  for (const name of ['Import', 'Inställningar']) {
    const box = await nav.getByRole('link', { name, exact: true }).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844 - 64, name);
  }
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: val under Mer navigerar, stänger listan och markerar Mer', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await narrow(page, 390, 844);
  const mer = nav.getByRole('button', { name: 'Mer' });
  assert.equal(await mer.getAttribute('data-active'), null);
  await mer.click();
  await nav.getByRole('link', { name: 'Inställningar', exact: true }).click();
  await page.getByRole('heading', { name: 'Inställningar' }).first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/installningar');
  assert.equal(await mer.getAttribute('aria-expanded'), 'false');
  assert.equal(await mer.getAttribute('data-active'), 'true');
  assert.ok(!(await nav.getByRole('link', { name: 'Inställningar', exact: true }).isVisible()));
  const top = await mer.evaluate((el) => getComputedStyle(el).borderTopColor);
  const yellow = await page.evaluate(() => { const d = document.createElement('i'); d.style.color = 'var(--zb-yellow)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  assert.equal(top, yellow);
  // En sida utanför Mer avmarkerar Mer.
  await nav.getByRole('link', { name: 'Tid', exact: true }).click();
  await nav.locator('a[aria-current="page"]', { hasText: 'Tid' }).waitFor();
  assert.equal(await mer.getAttribute('data-active'), null);
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: Mer med tangentbord, Esc och klick utanför', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await narrow(page, 390, 844);
  const mer = nav.getByRole('button', { name: 'Mer' });
  await mer.focus();
  await page.keyboard.press('Enter');
  assert.equal(await mer.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Tidslinje');
  assert.ok((await mer.getAttribute('aria-controls')).split(' ').every((id) => id !== ''));
  await page.keyboard.press('Escape');
  assert.equal(await mer.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Mer');
  await mer.click();
  await page.mouse.click(100, 200);
  assert.equal(await mer.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: ingen sida är bredare än skärmen', async (t) => {
  for (const hash of ['#/', '#/kostnader']) {
    const app = await openApp({ now: NOW, hash });
    t.after(app.close);
    await narrow(app.page, 390, 844);
    await app.page.getByRole('navigation').waitFor();
    await app.page.getByRole('heading').first().waitFor();
    assert.ok(await app.page.evaluate(() => document.documentElement.scrollWidth) <= 390, hash);
  }
});

test('dator: Mer är dold och alla nio val syns i samma ordning som förut', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  assert.ok(!(await nav.getByRole('button', { name: 'Mer' }).isVisible()));
  const items = await page.evaluate(() => [...document.querySelectorAll('.zb-nav__links > li')]
    .filter((li) => li.offsetParent !== null).map((li) => li.textContent.trim()));
  assert.deepEqual(items, ['Översikt', 'Tidslinje', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Moms', 'Underlag', 'Kunder', 'Inställningar', 'Logga ut']);
  const ys = await page.evaluate(() => [...document.querySelectorAll('.zb-nav__links > li')]
    .filter((li) => li.offsetParent !== null).map((li) => li.getBoundingClientRect().top));
  assert.deepEqual([...ys].sort((a, b) => a - b), ys);
  const logout = await nav.getByRole('button', { name: 'Logga ut' }).boundingBox();
  assert.ok(logout.y + logout.height > 800 - 60, `Logga ut ligger längst ned: ${logout.y}`);
  assert.deepEqual(app.errors, []);
});

test('mobilbredd: Mer och listan ryms vid 320 px, och tabbordningen i listan följer det som syns', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await narrow(page, 320, 700);
  const mer = nav.getByRole('button', { name: 'Mer' });
  const mb = await mer.boundingBox();
  assert.ok(mb.x >= 0 && mb.x + mb.width <= 320.5);
  await mer.click();
  const popup = await page.locator('#zb-nav-more').boundingBox();
  assert.ok(popup.x >= 0 && popup.x + popup.width <= 320 && popup.y >= 0 && popup.y + popup.height <= 700 - 64);
  assert.equal(await mer.getAttribute('aria-controls'), 'zb-nav-more');
  const order = [];
  for (let i = 0; i < 7; i += 1) {
    order.push(await page.evaluate(() => document.activeElement.textContent));
    await page.keyboard.press('Tab');
  }
  assert.deepEqual(order, ['Tidslinje', 'Import', 'Moms', 'Underlag', 'Kunder', 'Inställningar', 'Logga ut']);
  // Fokus ut ur listan stänger den.
  await page.keyboard.press('Tab');
  assert.equal(await mer.getAttribute('aria-expanded'), 'false');
});

test('dator: tangentbordsordningen är samma som förut', async (t) => {
  const app = await openApp({ now: NOW });
  t.after(app.close);
  const { page } = app;
  await page.getByRole('navigation').waitFor();
  const dom = await page.evaluate(() => [...document.querySelectorAll('.zb-nav a, .zb-nav button')]
    .filter((el) => el.offsetParent !== null).map((el) => el.textContent.trim()));
  assert.deepEqual(dom.slice(-11), ['Översikt', 'Tidslinje', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Moms', 'Underlag', 'Kunder', 'Inställningar', 'Logga ut']);
});

test('mobilbredd: Stanna i Logga ut-frågan lämnar fokus på Mer', async (t) => {
  const app = await openApp({ now: NOW, hash: '#/installningar' });
  t.after(app.close);
  const { page } = app;
  const nav = page.getByRole('navigation');
  await nav.waitFor();
  await narrow(page, 390, 844);
  await page.getByLabel('Standardtimpris (kr per timme)').fill('1 100');
  await nav.getByRole('button', { name: 'Mer' }).click();
  await nav.getByRole('button', { name: 'Logga ut' }).click();
  await page.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Mer');
});
