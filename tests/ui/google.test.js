// createGoogle i Node med påhittad fetch, lagring och inloggningsskript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogle, GoogleError, GOOGLE_SCOPES } from '../../js/google.js';

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const SHEET = 'AbC_123-xyzAbC_123-xyz';
const FOLDER = 'Fold3r_Id-0123456789';
const KEY = 'zb.google';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const token = (overrides = {}) => JSON.stringify({ accessToken: 'test-google-token', expiresAt: NOW + 3600_000, ...overrides });

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Påhittat Google-skript. reply(config) körs när requestAccessToken anropas. */
function fakeGis(reply) {
  const gis = {
    clients: [], revoked: [], loads: 0,
    accounts: { oauth2: {
      initTokenClient(config) {
        gis.clients.push(config);
        return { requestAccessToken: () => reply(config) };
      },
      revoke(accessToken, done) { gis.revoked.push(accessToken); done?.(); },
    } },
  };
  return gis;
}

function setup({ handler = () => json(200, {}), stored = token(), gis, now = () => NOW, clientId = CLIENT_ID } = {}) {
  const calls = [];
  const storage = memoryStorage(stored ? { [KEY]: stored } : {});
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers ?? {} });
    return handler(new URL(String(url)), calls);
  };
  const loadGis = gis && (async () => { gis.loads += 1; return gis; });
  const google = createGoogle({ clientId, storage, fetch, now, loadGis });
  return { google, calls, storage };
}

function quietConsole(t) {
  t.mock.method(console, 'error', () => {});
}

const grant = (config) => config.callback({ access_token: 'test-google-token', expires_in: 3600, scope: GOOGLE_SCOPES });

test('isConfigured och isConnected', () => {
  assert.equal(setup().google.isConfigured(), true);
  assert.equal(setup({ clientId: '' }).google.isConfigured(), false);
  assert.equal(setup().google.isConnected(), true);
  assert.equal(setup({ stored: null }).google.isConnected(), false);
  assert.equal(setup({ stored: 'inte json' }).google.isConnected(), false);
  // Går ut om exakt 60 s: räknas som utgången.
  assert.equal(setup({ stored: token({ expiresAt: NOW + 60_000 }) }).google.isConnected(), false);
  assert.equal(setup({ stored: token({ expiresAt: NOW + 60_001 }) }).google.isConnected(), true);
});

test('behörigheterna är exakt de två läsande', () => {
  assert.equal(GOOGLE_SCOPES,
    'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly');
});

test('connect laddar skriptet en gång och sparar token med utgångstid', async () => {
  const gis = fakeGis(grant);
  const { google, storage } = setup({ stored: null, gis });
  await google.connect();
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), { accessToken: 'test-google-token', expiresAt: NOW + 3600_000 });
  assert.equal(google.isConnected(), true);
  assert.equal(gis.clients[0].client_id, CLIENT_ID);
  assert.equal(gis.clients[0].scope, GOOGLE_SCOPES);
  await google.connect();
  assert.equal(gis.loads, 1);
  assert.equal(gis.clients.length, 2);
});

test('connect anropar requestAccessToken direkt när skriptet redan är laddat', async () => {
  let requested = 0;
  const gis = fakeGis((config) => { requested += 1; grant(config); });
  const { google } = setup({ stored: null, gis });
  await google.preload();
  const pending = google.connect();
  assert.equal(requested, 1); // samma klick, ingen väntan på nätet
  await pending;
});

test('stängt eller blockerat fönster ger popup; nekat godkännande och för få behörigheter ger denied', async () => {
  const denied = ['denied', 'Google nekade åtkomst. Anslut Drive igen och godkänn läsning.'];
  const popup = ['popup', 'Google-fönstret stängdes eller blockerades. Försök igen.'];
  const cases = [
    [(config) => config.error_callback({ type: 'popup_closed' }), popup],
    [(config) => config.error_callback({ type: 'popup_failed_to_open' }), popup],
    [(config) => config.error_callback({ type: 'unknown' }), denied],
    [(config) => config.callback({ error: 'access_denied' }), denied],
    [(config) => config.callback({ access_token: 'x', expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' }), denied],
  ];
  for (const [reply, [code, message]] of cases) {
    const { google, storage } = setup({ stored: null, gis: fakeGis(reply) });
    await assert.rejects(google.connect(), (err) => {
      assert.ok(err instanceof GoogleError);
      assert.equal(err.code, code);
      assert.equal(err.message, message);
      return true;
    });
    assert.equal(storage.getItem(KEY), null);
  }
});

test('skript som inte går att ladda ger unreachable, och nästa försök laddar igen', async (t) => {
  quietConsole(t);
  let loads = 0;
  const gis = fakeGis(grant);
  const google = createGoogle({
    clientId: CLIENT_ID, storage: memoryStorage(), now: () => NOW,
    loadGis: async () => { loads += 1; if (loads === 1) throw new Error('nät'); return gis; },
  });
  await assert.rejects(google.connect(), { code: 'unreachable', message: 'Det gick inte att nå Google Drive.' });
  await google.connect();
  assert.equal(loads, 2);
});

test('disconnect tar bort token och återkallar den hos Google', async () => {
  const gis = fakeGis(grant);
  const { google, storage } = setup({ stored: null, gis });
  await google.connect();
  await google.disconnect();
  assert.equal(storage.getItem(KEY), null);
  assert.equal(google.isConnected(), false);
  assert.deepEqual(gis.revoked, ['test-google-token']);
  assert.equal(gis.loads, 1);
});

test('disconnect efter omladdning laddar skriptet och återkallar token', async () => {
  const gis = fakeGis(grant);
  const { google, storage } = setup({ gis }); // token sparad, skriptet inte laddat
  const pending = google.disconnect();
  assert.equal(storage.getItem(KEY), null); // borta direkt, utan att vänta på nätet
  await pending;
  assert.equal(gis.loads, 1);
  assert.deepEqual(gis.revoked, ['test-google-token']);
});

test('disconnect när skriptet inte går att ladda tar ändå bort token och kastar inte', async (t) => {
  quietConsole(t);
  const storage = memoryStorage({ [KEY]: token() });
  const google = createGoogle({
    clientId: CLIENT_ID, storage, now: () => NOW, loadGis: async () => { throw new Error('nät'); },
  });
  await google.disconnect();
  assert.equal(storage.getItem(KEY), null);
});

test('disconnect utan token återkallar ingenting', async () => {
  const gis = fakeGis(grant);
  const { google } = setup({ stored: null, gis });
  await google.disconnect();
  assert.equal(gis.loads, 0);
  assert.deepEqual(gis.revoked, []);
});

test('readSheet skickar Bearer-token och rätt parametrar', async () => {
  const values = [['Datum', 'Leverantör'], [46361, 'Leverantör AB']];
  const { google, calls } = setup({ handler: () => json(200, { range: "'Kostnader'!A1:Z2", values }) });
  assert.deepEqual(await google.readSheet(SHEET, 'Kostnader'), values);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url,
    `https://sheets.googleapis.com/v4/spreadsheets/${SHEET}/values/'Kostnader'!A%3AZ`
    + '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-google-token');
});

test('readSheet svarar [] för en tom flik', async () => {
  const { google } = setup({ handler: () => json(200, { range: "'Kostnader'!A1:Z1000" }) });
  assert.deepEqual(await google.readSheet(SHEET, 'Kostnader'), []);
});

test('utan token kastas not_connected utan anrop', async () => {
  for (const stored of [null, token({ expiresAt: NOW + 30_000 })]) {
    const { google, calls } = setup({ stored });
    await assert.rejects(google.readSheet(SHEET, 'Kostnader'),
      { name: 'GoogleError', code: 'not_connected', message: 'Anslut Drive för att se kostnader.' });
    await assert.rejects(google.listFolderTree(FOLDER), { code: 'not_connected' });
    assert.equal(calls.length, 0);
  }
});

test('401 ger expired och tar bort token; 403 denied; 404 not_found; 400 Unable to parse range ger missing_tab; nätverksfel unreachable', async (t) => {
  quietConsole(t);
  const parseError = { error: { code: 400, message: "Unable to parse range: 'Kostnader'!A:Z", status: 'INVALID_ARGUMENT' } };
  const cases = [
    [() => json(401, { error: { code: 401 } }), 'expired', 'Anslut Drive igen.'],
    [() => json(403, { error: { code: 403 } }), 'denied', 'Google nekade åtkomst. Anslut Drive igen och godkänn läsning.'],
    [() => json(404, { error: { code: 404 } }), 'not_found', 'Arket eller mappen hittades inte. Kontrollera länkarna i Inställningar.'],
    [() => json(400, parseError), 'missing_tab', 'Fliken Kostnader finns inte i arket.'],
    [() => { throw new TypeError('Failed to fetch'); }, 'unreachable', 'Det gick inte att nå Google Drive.'],
    [() => json(500, {}), 'unreachable', 'Det gick inte att nå Google Drive.'],
    [() => json(503, {}), 'unreachable', 'Det gick inte att nå Google Drive.'],
    [() => new Response('<html>', { status: 200 }), 'unreachable', 'Det gick inte att nå Google Drive.'],
  ];
  for (const [handler, code, message] of cases) {
    for (const read of [(g) => g.readSheet(SHEET, 'Kostnader'), (g) => g.listFolderTree(FOLDER)]) {
      const { google, storage } = setup({ handler });
      await assert.rejects(read(google), (err) => {
        assert.ok(err instanceof GoogleError, code);
        assert.equal(err.code, code);
        assert.equal(err.message, message);
        return true;
      });
      assert.equal(storage.getItem(KEY) === null, code === 'expired', code);
    }
  }
});

test('400 med annat fel är inte missing_tab', async (t) => {
  quietConsole(t);
  const { google } = setup({ handler: () => json(400, { error: { code: 400, message: 'Invalid value' } }) });
  await assert.rejects(google.readSheet(SHEET, 'Kostnader'), { code: 'unreachable' });
});

test('listFolderTree följer pageToken, går in i undermappar och utesluter mappar och Google-dokument', async () => {
  const link = (id) => `https://drive.google.com/file/d/${id}/view`;
  const pages = {
    [`${FOLDER}|`]: { nextPageToken: 'sida-2', files: [
      { id: 'File_00000001', name: 'kvitto-skrivbord.pdf', mimeType: 'application/pdf', webViewLink: link('File_00000001') },
      { id: 'Fixade_000001', name: 'Fixade', mimeType: FOLDER_TYPE, webViewLink: 'x' },
    ] },
    [`${FOLDER}|sida-2`]: { files: [
      { id: 'File_00000002', name: 'Exempelbutiken.jpg', mimeType: 'image/jpeg', webViewLink: link('File_00000002') },
      { id: 'Doc_000000001', name: 'Anteckningar', mimeType: 'application/vnd.google-apps.document', webViewLink: 'x' },
      { id: 'Short_0000001', name: 'Genväg', mimeType: 'application/vnd.google-apps.shortcut', webViewLink: 'x' },
    ] },
    'Fixade_000001|': { files: [
      { id: 'File_00000003', name: 'kvitto-skärm.pdf', mimeType: 'application/pdf', webViewLink: link('File_00000003') },
      { id: 'Year_00000001', name: '2026', mimeType: FOLDER_TYPE, webViewLink: 'x' },
    ] },
    'Year_00000001|': { files: [
      { id: 'File_00000004', name: 'kvitto-mus.png', mimeType: 'image/png', webViewLink: link('File_00000004') },
    ] },
  };
  const { google, calls } = setup({ handler: (url) => {
    const parent = /^'([^']+)' in parents and trashed=false$/.exec(url.searchParams.get('q'))[1];
    return json(200, pages[`${parent}|${url.searchParams.get('pageToken') ?? ''}`]);
  } });
  const files = await google.listFolderTree(FOLDER);
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  assert.deepEqual(files.sort(byId), [
    { id: 'File_00000001', name: 'kvitto-skrivbord.pdf', mimeType: 'application/pdf', folderPath: '', webViewLink: link('File_00000001') },
    { id: 'File_00000002', name: 'Exempelbutiken.jpg', mimeType: 'image/jpeg', folderPath: '', webViewLink: link('File_00000002') },
    { id: 'File_00000003', name: 'kvitto-skärm.pdf', mimeType: 'application/pdf', folderPath: 'Fixade', webViewLink: link('File_00000003') },
    { id: 'File_00000004', name: 'kvitto-mus.png', mimeType: 'image/png', folderPath: 'Fixade/2026', webViewLink: link('File_00000004') },
  ]);
  assert.equal(calls.length, 4);
  const first = new URL(calls[0].url);
  assert.equal(first.origin + first.pathname, 'https://www.googleapis.com/drive/v3/files');
  assert.equal(first.searchParams.get('q'), `'${FOLDER}' in parents and trashed=false`);
  assert.equal(first.searchParams.get('fields'), 'nextPageToken,files(id,name,mimeType,webViewLink)');
  assert.equal(first.searchParams.get('pageSize'), '1000');
  assert.equal(first.searchParams.get('pageToken'), null);
  assert.ok(calls.every((c) => c.headers.Authorization === 'Bearer test-google-token'));
  assert.equal(calls.filter((c) => new URL(c.url).searchParams.get('pageToken') === 'sida-2').length, 1);
});

test('listFolderTree går högst 5 nivåer ned', async () => {
  // Kedjan N0 → N1 → … → N7, med en fil i varje mapp.
  const level = (url) => Number(/'N(\d)_0{9}' in parents/.exec(url.searchParams.get('q'))[1]);
  const { google, calls } = setup({ handler: (url) => {
    const n = level(url);
    return json(200, { files: [
      { id: `F${n}_000000000`, name: `kvitto-${n}.pdf`, mimeType: 'application/pdf', webViewLink: 'x' },
      { id: `N${n + 1}_000000000`, name: `m${n + 1}`, mimeType: FOLDER_TYPE, webViewLink: 'x' },
    ] });
  } });
  const files = await google.listFolderTree('N0_000000000');
  assert.deepEqual(files.map((f) => f.folderPath).sort(), ['', 'm1', 'm1/m2', 'm1/m2/m3', 'm1/m2/m3/m4', 'm1/m2/m3/m4/m5']);
  assert.deepEqual(calls.map((c) => level(new URL(c.url))), [0, 1, 2, 3, 4, 5]);
});
