// Startar appen i en riktig webbläsare mot en låtsad Supabase och en påhittad Google (tests/ui/google.js).
// Playwright är installerat globalt och går inte att ladda med ESM-import.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGoogle } from './google.js';

const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FAKE_HOST = 'fake.supabase.co';
export const TEST_GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const testConfig = (googleClientId) => `window.ZB_CONFIG = ${JSON.stringify({
  supabaseUrl: `https://${FAKE_HOST}`, supabasePublishableKey: 'sb_publishable_test', googleClientId,
})};\n`;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.ttf': 'font/ttf', '.png': 'image/png',
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export const TEST_SESSION = {
  accessToken: 'test-access', refreshToken: 'test-refresh', userId: '00000000-0000-0000-0000-000000000001',
};

/** Statisk server för repot. config.js ersätts med den låtsade Supabase-adressen och testets klient-id. */
async function startServer(googleClientId) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/config.js') {
      res.writeHead(200, { 'Content-Type': TYPES['.js'] });
      res.end(testConfig(googleClientId));
      return;
    }
    const file = normalize(join(ROOT, path === '/' ? 'index.html' : path));
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function parseBody(request) {
  const text = request.postData();
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return text; }
}

/**
 * Öppnar appen.
 * routes: [{ method, path: RegExp, reply(req) → { status = 200, json } }]. path matchas mot sökväg + frågesträng,
 *   till exempel '/rest/v1/customers?select=*'. req = { method, url, path, headers, body, bytes }, där bytes är
 *   kroppen som Buffer (t.ex. en uppladdad PDF) eller null.
 *   Om reply kastar avbryts anropet som ett nätfel. Obesvarade anrop får [].
 * storage: värden som ligger i localStorage från början, t.ex. { 'zb.charts': 'open' }.
 * now: tidpunkt (Date, ms eller ISO-sträng) som webbläsarens klocka låses till. Tidszonen är Europe/Stockholm.
 * google: inställningar för den påhittade Google (se createFakeGoogle i google.js). googleClientId: klient-id:t i
 *   config.js ('' = inloggningen är inte inställd).
 * Returnerar { page, requests, google, errors, close }, där requests är anropen till Supabase och google.requests
 *   anropen till Google.
 */
export async function openApp({
  routes = [], session = true, hash = '#/tid', now, google: googleOptions, googleClientId = TEST_GOOGLE_CLIENT_ID, storage = {},
} = {}) {
  const server = await startServer(googleClientId);
  const google = createFakeGoogle(googleOptions);
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 }, locale: 'sv-SE', timezoneId: 'Europe/Stockholm',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const requests = [];
  const errors = [];
  page.on('pageerror', (err) => errors.push(err));

  const nowMs = now === undefined ? Date.now() : new Date(now).getTime();
  if (now !== undefined) await page.clock.setFixedTime(nowMs);
  if (session) {
    const stored = { ...TEST_SESSION, expiresAt: Math.floor(nowMs / 1000) + 3600 };
    // Bara vid första laddningen, så att en utloggning håller efter omladdning.
    await page.addInitScript((value) => {
      if (!sessionStorage.getItem('zb.harness')) {
        sessionStorage.setItem('zb.harness', '1');
        localStorage.setItem('zb.session', value);
      }
    }, JSON.stringify(stored));
  }

  await page.addInitScript((values) => {
    for (const [key, value] of Object.entries(values)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, storage);

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (google.handles(url)) return google.handle(route);
    if (url.hostname !== FAKE_HOST) return route.abort(); // t.ex. typsnitt: testerna går inte ut på nätet
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    const req = {
      method: request.method(), url: url.href, path: url.pathname + url.search,
      headers: request.headers(), body: parseBody(request), bytes: request.postDataBuffer(),
    };
    requests.push(req);
    const match = routes.find((r) => (r.method ?? 'GET').toUpperCase() === req.method && r.path.test(req.path));
    let reply = { status: 200, json: [] };
    if (match) {
      try {
        reply = await match.reply(req);
      } catch {
        return route.abort('failed');
      }
    }
    const { status = 200, json } = reply ?? {};
    return route.fulfill({
      status, headers: { ...CORS, 'Content-Type': 'application/json' },
      body: json === undefined ? '' : JSON.stringify(json),
    });
  });

  await page.goto(`http://127.0.0.1:${server.address().port}/${hash}`);

  async function close() {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  return { page, requests, google, errors, close };
}
