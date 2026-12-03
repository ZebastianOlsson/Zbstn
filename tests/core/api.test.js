import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, ApiError } from '../../js/api.js';

const URL_ = 'https://fake.supabase.co';
const KEY = 'sb_publishable_test';
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const NOW_S = Math.floor(NOW / 1000);

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function storedSession(overrides = {}) {
  return JSON.stringify({
    accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: NOW_S + 3600, userId: 'user-1', ...overrides,
  });
}

function json(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });
}

// En påhittad fetch: handler(call) får { url, method, headers, body } och svarar med en Response.
function setup(handler, { session = storedSession() } = {}) {
  const calls = [];
  const storage = memoryStorage(session ? { 'zb.session': session } : {});
  const fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body };
    calls.push(call);
    return handler(call, calls);
  };
  const api = createApi({ url: URL_, key: KEY, storage, fetch, now: () => NOW });
  return { api, calls, storage };
}

function quietConsole(t) {
  t.mock.method(console, 'error', () => {});
}

test('select skickar apikey och bearer', async () => {
  const { api, calls } = setup(() => json(200, [{ id: 1 }]));
  const rows = await api.select('customers', 'select=*&order=name.asc');
  assert.deepEqual(rows, [{ id: 1 }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `${URL_}/rest/v1/customers?select=*&order=name.asc`);
  assert.equal(calls[0].headers.apikey, KEY);
  assert.equal(calls[0].headers.Authorization, 'Bearer access-1');
});

test('selectAll hämtar 2 500 rader i tre sidor', async () => {
  const total = 2500;
  const { api, calls } = setup(({ url }) => {
    const params = new URL(url).searchParams;
    const limit = Number(params.get('limit'));
    const offset = Number(params.get('offset'));
    const n = Math.max(0, Math.min(limit, total - offset));
    return json(200, Array.from({ length: n }, (_, i) => ({ id: offset + i + 1 })));
  });
  const rows = await api.selectAll('time_entries', 'select=id&order=id.asc');
  assert.equal(rows.length, 2500);
  assert.equal(rows[2499].id, 2500);
  const pages = calls.map(({ url }) => new URL(url).searchParams);
  assert.deepEqual(pages.map((p) => p.get('offset')), ['0', '1000', '2000']);
  assert.ok(pages.every((p) => p.get('limit') === '1000' && p.get('select') === 'id' && p.get('order') === 'id.asc'));
});

test('selectAll med exakt 1 000 rader gör ett anrop till och slutar på en tom sida', async () => {
  const { api, calls } = setup(({ url }) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    return json(200, offset === 0 ? Array.from({ length: 1000 }, (_, i) => ({ id: i })) : []);
  });
  const rows = await api.selectAll('customers', '');
  assert.equal(rows.length, 1000);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `${URL_}/rest/v1/customers?limit=1000&offset=0`);
});

test('401 → förnyar sessionen och gör om anropet', async () => {
  const { api, calls, storage } = setup(({ url, headers }) => {
    if (url.includes('/auth/v1/token')) {
      return json(200, { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, expires_at: NOW_S + 3600, user: { id: 'user-1' } });
    }
    return headers.Authorization === 'Bearer access-2' ? json(201, [{ id: 7 }]) : json(401, { code: 'PGRST301', message: 'JWT expired' });
  });
  const rows = await api.insert('customers', { name: 'Kund AB' });
  assert.deepEqual(rows, [{ id: 7 }]);
  assert.equal(calls.length, 3);
  const [first, refresh, retry] = calls;
  assert.equal(first.headers.Authorization, 'Bearer access-1');
  assert.equal(refresh.url, `${URL_}/auth/v1/token?grant_type=refresh_token`);
  assert.equal(refresh.method, 'POST');
  assert.equal(refresh.headers.apikey, KEY);
  assert.deepEqual(JSON.parse(refresh.body), { refresh_token: 'refresh-1' });
  assert.equal(retry.headers.Authorization, 'Bearer access-2');
  assert.equal(retry.body, first.body);
  const saved = JSON.parse(storage.getItem('zb.session'));
  assert.deepEqual(saved, { accessToken: 'access-2', refreshToken: 'refresh-2', expiresAt: NOW_S + 3600, userId: 'user-1' });
  assert.equal(api.session().accessToken, 'access-2');
});

test('mindre än 60 s kvar → förnyar före anropet', async () => {
  const { api, calls } = setup(({ url }) => {
    if (url.includes('/auth/v1/token')) {
      return json(200, { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, user: { id: 'user-1' } });
    }
    return json(200, []);
  }, { session: storedSession({ expiresAt: NOW_S + 59 }) });
  await api.select('customers', 'select=*');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.endsWith('grant_type=refresh_token'));
  assert.equal(calls[1].headers.Authorization, 'Bearer access-2');
  assert.equal(api.session().expiresAt, NOW_S + 3600);
});

test('samtidiga anrop delar på en förnyelse', async () => {
  const { api, calls } = setup(({ url }) => {
    if (url.includes('/auth/v1/token')) {
      return json(200, { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, user: { id: 'user-1' } });
    }
    return json(200, []);
  }, { session: storedSession({ expiresAt: NOW_S - 10 }) });
  await Promise.all([api.select('a', ''), api.select('b', ''), api.rpc('f', {})]);
  assert.equal(calls.filter((c) => c.url.includes('/auth/v1/token')).length, 1);
});

test('misslyckad förnyelse loggar ut', async (t) => {
  quietConsole(t);
  const { api, calls, storage } = setup(({ url }) => {
    if (url.includes('/auth/v1/token')) return json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
    return json(401, { code: 'PGRST301', message: 'JWT expired' });
  });
  let signedOut = 0;
  api.onSignedOut(() => { signedOut += 1; });
  await assert.rejects(api.select('customers', 'select=*'), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.message, 'Du har loggats ut. Logga in igen.');
    assert.equal(err.status, 401);
    return true;
  });
  assert.equal(signedOut, 1);
  assert.equal(storage.getItem('zb.session'), null);
  assert.equal(api.session(), null);
  assert.equal(calls.length, 2);
});

test('ZB400 visar databasens mening', async () => {
  const message = 'Det finns redan en kund som heter Kund AB.';
  const { api } = setup(() => json(400, { code: 'ZB400', message, details: null, hint: null }));
  await assert.rejects(api.rpc('import_diary', { p_source_text: 'x' }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.message, message);
    assert.equal(err.status, 400);
    assert.equal(err.code, 'ZB400');
    return true;
  });
});

test('nätfel ger meddelandet om databasen', async (t) => {
  quietConsole(t);
  const { api } = setup(() => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api.select('customers', 'select=*'), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.message, 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.');
    return true;
  });
});

test('okänt fel ger Något gick fel', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { api } = setup(() => json(500, { code: '42P01', message: 'relation "x" does not exist' }));
  await assert.rejects(api.update('customers', 'id=eq.1', { name: 'Kund AB' }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.message, 'Något gick fel. Försök igen.');
    assert.equal(err.status, 500);
    assert.equal(err.code, '42P01');
    return true;
  });
  assert.equal(logged.mock.callCount(), 1);
});

test('insert, update och remove skickar Prefer return=representation', async () => {
  const { api, calls } = setup(() => json(200, [{ id: 1 }]));
  await api.insert('customers', [{ name: 'Kund AB' }]);
  await api.update('customers', 'id=eq.1', { name: 'Kund AB' });
  await api.remove('customers', 'id=eq.1');
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'PATCH', 'DELETE']);
  assert.deepEqual(calls.map((c) => c.url), [
    `${URL_}/rest/v1/customers`, `${URL_}/rest/v1/customers?id=eq.1`, `${URL_}/rest/v1/customers?id=eq.1`,
  ]);
  for (const c of calls) assert.equal(c.headers.Prefer, 'return=representation');
  assert.deepEqual(JSON.parse(calls[0].body), [{ name: 'Kund AB' }]);
  assert.deepEqual(JSON.parse(calls[1].body), { name: 'Kund AB' });
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
});

test('upsert skickar merge-duplicates och exakt de kolumner som anges', async () => {
  const { api, calls } = setup(() => json(201, [{ owner_id: 'user-1', default_hourly_rate_ore: 100000 }]));
  const rows = await api.upsert('company_settings', { default_hourly_rate_ore: 100000 });
  assert.deepEqual(rows, [{ owner_id: 'user-1', default_hourly_rate_ore: 100000 }]);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${URL_}/rest/v1/company_settings`);
  assert.equal(calls[0].headers.Prefer, 'return=representation,resolution=merge-duplicates');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.equal(calls[0].body, JSON.stringify({ default_hourly_rate_ore: 100000 }));
});

test('rpc skickar argumenten och klarar tomt svar', async () => {
  const { api, calls } = setup(({ url }) => (url.endsWith('/rpc/count') ? json(200, 3) : new Response(null, { status: 204 })));
  assert.equal(await api.rpc('count', { p_year: 2026 }), 3);
  assert.equal(await api.rpc('touch'), null);
  assert.equal(calls[0].url, `${URL_}/rest/v1/rpc/count`);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].body), { p_year: 2026 });
  assert.deepEqual(JSON.parse(calls[1].body), {});
});

test('upload som redan finns', async () => {
  const { api, calls } = setup(() => json(409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }));
  const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
  assert.deepEqual(await api.upload('invoices', 'user-1/2026-001.pdf', blob, 'application/pdf'), { alreadyExists: true });
  assert.equal(calls[0].url, `${URL_}/storage/v1/object/invoices/user-1/2026-001.pdf`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['x-upsert'], 'false');
  assert.equal(calls[0].headers['Content-Type'], 'application/pdf');
  assert.equal(calls[0].headers.Authorization, 'Bearer access-1');
  assert.equal(calls[0].body, blob);
});

test('upload: 400 med Duplicate räknas som redan finns, ny fil som lyckad', async () => {
  let n = 0;
  const { api } = setup(() => (n++ === 0
    ? json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
    : json(200, { Key: 'invoices/user-1/a.pdf' })));
  const blob = new Blob(['x']);
  assert.deepEqual(await api.upload('invoices', 'user-1/a.pdf', blob, 'application/pdf'), { alreadyExists: true });
  assert.deepEqual(await api.upload('invoices', 'user-1/a.pdf', blob, 'application/pdf'), { alreadyExists: false });
});

test('signedUrl ger hela adressen', async () => {
  const { api, calls } = setup(() => json(200, { signedURL: '/object/sign/receipts/user-1/a.jpg?token=abc' }));
  const url = await api.signedUrl('receipts', 'user-1/a.jpg', 60);
  assert.equal(url, `${URL_}/storage/v1/object/sign/receipts/user-1/a.jpg?token=abc`);
  assert.equal(calls[0].url, `${URL_}/storage/v1/object/sign/receipts/user-1/a.jpg`);
  assert.deepEqual(JSON.parse(calls[0].body), { expiresIn: 60 });
});

test('signIn sparar sessionen', async () => {
  const { api, calls, storage } = setup(() => json(200, {
    access_token: 'access-9', refresh_token: 'refresh-9', expires_in: 3600, expires_at: NOW_S + 3600, user: { id: 'user-9' },
  }), { session: null });
  assert.equal(api.session(), null);
  const session = await api.signIn('kund@example.com', 'hemligt');
  assert.deepEqual(session, { accessToken: 'access-9', refreshToken: 'refresh-9', expiresAt: NOW_S + 3600, userId: 'user-9' });
  assert.deepEqual(JSON.parse(storage.getItem('zb.session')), session);
  assert.equal(calls[0].url, `${URL_}/auth/v1/token?grant_type=password`);
  assert.equal(calls[0].headers.apikey, KEY);
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(calls[0].body), { email: 'kund@example.com', password: 'hemligt' });
});

test('signIn med fel lösenord', async () => {
  for (const body of [
    { error: 'invalid_grant', error_description: 'Invalid login credentials' },
    { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' },
  ]) {
    const { api, storage } = setup(() => json(400, body), { session: null });
    await assert.rejects(api.signIn('kund@example.com', 'fel'), (err) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.message, 'Fel e-post eller lösenord.');
      assert.equal(err.status, 400);
      return true;
    });
    assert.equal(storage.getItem('zb.session'), null);
  }
});

test('signOut raderar sessionen även när utloggningen misslyckas', async (t) => {
  quietConsole(t);
  const { api, calls, storage } = setup(() => { throw new TypeError('Failed to fetch'); });
  const events = [];
  api.onSignedOut((event) => { events.push(event); });
  await api.signOut();
  assert.equal(storage.getItem('zb.session'), null);
  assert.deepEqual(events, [{ voluntary: true }]);
  // Bara den här enheten loggas ut; andra enheter och flikar behåller sina sessioner hos Supabase.
  assert.equal(calls[0].url, `${URL_}/auth/v1/logout?scope=local`);
  assert.equal(calls[0].headers.Authorization, 'Bearer access-1');
});

test('utan session ger anrop utloggning', async () => {
  const { api, calls } = setup(() => json(200, []), { session: null });
  await assert.rejects(api.select('customers', ''), { message: 'Du har loggats ut. Logga in igen.' });
  assert.equal(calls.length, 0);
});

// Förnyelsen: bara ett avvisat refresh token loggar ut. Tillfälliga fel behåller sessionen.
function refreshFails(refreshReply) {
  return setup(({ url }) => {
    if (url.includes('/auth/v1/token')) return refreshReply();
    return json(401, { code: 'PGRST301', message: 'JWT expired' });
  });
}

for (const [status, body] of [
  [400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' }],
  [401, { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }],
  [403, { code: 'session_not_found', msg: 'Session not found' }],
]) {
  test(`förnyelse avvisad med ${status} loggar ut`, async (t) => {
    quietConsole(t);
    const { api, storage } = refreshFails(() => json(status, body));
    const events = [];
    api.onSignedOut((event) => { events.push(event); });
    await assert.rejects(api.select('customers', ''), { message: 'Du har loggats ut. Logga in igen.' });
    // Ofrivillig utloggning: appen behåller sidan och det ägaren skrivit.
    assert.deepEqual(events, [{ voluntary: false }]);
    assert.equal(storage.getItem('zb.session'), null);
  });
}

for (const status of [500, 503, 429]) {
  test(`förnyelse med ${status} behåller sessionen`, async (t) => {
    quietConsole(t);
    const { api, storage } = refreshFails(() => json(status, { msg: 'Temporary error' }));
    let signedOut = 0;
    api.onSignedOut(() => { signedOut += 1; });
    await assert.rejects(api.select('customers', ''), (err) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.message, 'Något gick fel. Försök igen.');
      assert.equal(err.status, status);
      return true;
    });
    assert.equal(signedOut, 0);
    assert.equal(storage.getItem('zb.session'), storedSession());
  });
}

test('förnyelse utan nät behåller sessionen', async (t) => {
  quietConsole(t);
  const { api, storage } = refreshFails(() => { throw new TypeError('Failed to fetch'); });
  let signedOut = 0;
  api.onSignedOut(() => { signedOut += 1; });
  await assert.rejects(api.select('customers', ''), {
    message: 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.',
  });
  assert.equal(signedOut, 0);
  assert.equal(storage.getItem('zb.session'), storedSession());
});
