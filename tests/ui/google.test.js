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

function setup({
  handler = () => json(200, {}), stored = token(), gis, now = () => NOW, clientId = CLIENT_ID, loadPicker,
} = {}) {
  const calls = [];
  const storage = memoryStorage(stored ? { [KEY]: stored } : {});
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    return handler(new URL(String(url)), calls);
  };
  const loadGis = gis && (async () => { gis.loads += 1; return gis; });
  const google = createGoogle({ clientId, storage, fetch, now, loadGis, loadPicker });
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

test('behörigheterna är exakt de två läsande och drive.file', () => {
  assert.equal(GOOGLE_SCOPES,
    'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly '
    + 'https://www.googleapis.com/auth/drive.file');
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
  const denied = ['denied', 'Google nekade åtkomst. Anslut Drive igen och godkänn alla tre behörigheterna.'];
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
    [() => json(403, { error: { code: 403 } }), 'denied', 'Google nekade åtkomst. Anslut Drive igen och godkänn alla tre behörigheterna.'],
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

// ---- createFile ----

const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe, 0x80]); // %PDF + icke-text
const FILE = { name: 'Faktura-7.pdf', mimeType: 'application/pdf', bytes: PDF_BYTES };

test('createFile: skickar till mappen med token', async () => {
  const { google, calls } = setup({ handler: () => json(200, { id: 'F1le_Id-0123456789' }) });
  assert.deepEqual(await google.createFile(FOLDER, FILE), { id: 'F1le_Id-0123456789' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, UPLOAD_URL);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-google-token');
  const boundary = /^multipart\/related; boundary=(.+)$/.exec(calls[0].headers['Content-Type'])[1];
  const body = Buffer.from(await calls[0].body.arrayBuffer());
  const text = body.toString('latin1');
  assert.ok(text.includes('"parents":["Fold3r_Id-0123456789"]'));
  assert.ok(text.includes('"name":"Faktura-7.pdf"'));
  assert.ok(text.includes('"mimeType":"application/pdf"'));
  assert.ok(text.startsWith(`--${boundary}\r\n`));
  assert.ok(text.endsWith(`\r\n--${boundary}--`));
  assert.ok(body.includes(Buffer.from(PDF_BYTES)), 'filens bytes ska vara oförändrade');
});

test('createFile: tar emot Blob', async () => {
  const { google, calls } = setup({ handler: () => json(200, { id: 'F1le_Id-0123456789' }) });
  await google.createFile(FOLDER, { ...FILE, bytes: new Blob([PDF_BYTES]) });
  assert.ok(Buffer.from(await calls[0].body.arrayBuffer()).includes(Buffer.from(PDF_BYTES)));
});

test('createFile: felkoder', async (t) => {
  quietConsole(t);
  const forbidden = (reason) => json(403, { error: { errors: [{ reason }] } });
  const cases = [
    [() => json(401, {}), 'expired', true],
    [() => json(404, {}), 'folder_missing', false],
    [() => forbidden('insufficientPermissions'), 'expired', true],
    [() => json(403, {}), 'expired', true],
    [() => forbidden('storageQuotaExceeded'), 'drive_full', false],
    [() => forbidden('userRateLimitExceeded'), 'unreachable', false],
    [() => forbidden('rateLimitExceeded'), 'unreachable', false],
    [() => forbidden('dailyLimitExceeded'), 'unreachable', false],
    [() => json(413, {}), 'unreachable', false],
    [() => json(500, {}), 'unreachable', false],
    [() => { throw new TypeError('Failed to fetch'); }, 'unreachable', false],
    [() => new Response('<html>', { status: 200 }), 'unreachable', false],
  ];
  for (const [handler, code, removed] of cases) {
    const { google, storage } = setup({ handler });
    await assert.rejects(google.createFile(FOLDER, FILE), (err) => {
      assert.ok(err instanceof GoogleError);
      assert.equal(err.code, code);
      return true;
    });
    assert.equal(storage.getItem(KEY) === null, removed, code);
  }
});

test('createFile: 404 ger folder_missing', async () => {
  const { google } = setup({ handler: () => json(404, { error: { code: 404 } }) });
  await assert.rejects(google.createFile(FOLDER, FILE),
    { code: 'folder_missing', message: 'Mappen hittades inte i Drive. Välj mappen igen i Inställningar.' });
});

test('createFile: 403 utan drive.file ger expired och tar bort token', async () => {
  const { google, storage } = setup({ handler: () => json(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }) });
  await assert.rejects(google.createFile(FOLDER, FILE), { code: 'expired' });
  assert.equal(storage.getItem(KEY), null);
});

test('createFile: full Drive ger drive_full', async () => {
  const { google, storage } = setup({ handler: () => json(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } }) });
  await assert.rejects(google.createFile(FOLDER, FILE), { code: 'drive_full', message: 'Din Google Drive är full.' });
  assert.notEqual(storage.getItem(KEY), null);
});

test('createFile: nätfel ger unreachable', async (t) => {
  quietConsole(t);
  const { google } = setup({ handler: () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(google.createFile(FOLDER, FILE), { code: 'unreachable' });
});

test('createFile: utan token ger not_connected', async () => {
  const { google, calls } = setup({ stored: null });
  await assert.rejects(google.createFile(FOLDER, FILE), { code: 'not_connected' });
  assert.equal(calls.length, 0);
});

// ---- pickFolder ----

const API_KEY = 'AIzaTEST_fake-key_0123456789';

/** Påhittad picker. reply(builder) körs när setVisible(true) anropas och svarar med callbackens argument. */
function fakePicker(reply) {
  const picker = {
    builders: [], views: [], loads: 0,
    ViewId: { FOLDERS: 'folders' },
    Action: { PICKED: 'picked', CANCEL: 'cancel' },
    DocsView: class {
      constructor(viewId) { this.viewId = viewId; this.calls = {}; picker.views.push(this); }
      setSelectFolderEnabled(v) { this.calls.selectFolder = v; return this; }
      setIncludeFolders(v) { this.calls.includeFolders = v; return this; }
      setMimeTypes(v) { this.calls.mimeTypes = v; return this; }
    },
    PickerBuilder: class {
      constructor() { this.settings = {}; picker.builders.push(this.settings); }
      addView(v) { this.settings.view = v; return this; }
      setOAuthToken(v) { this.settings.oauthToken = v; return this; }
      setDeveloperKey(v) { this.settings.developerKey = v; return this; }
      setAppId(v) { this.settings.appId = v; return this; }
      setLocale(v) { this.settings.locale = v; return this; }
      setCallback(v) { this.settings.callback = v; return this; }
      build() { return { setVisible: (visible) => { if (visible) reply(this.settings); } }; }
    },
  };
  return picker;
}

const pickerLoader = (picker) => async () => { picker.loads += 1; return picker; };

test('pickFolder: utan nyckel ger no_api_key', async () => {
  const picker = fakePicker(() => {});
  const { google } = setup({ loadPicker: pickerLoader(picker) });
  for (const key of ['', undefined, null]) {
    await assert.rejects(google.pickFolder(key), { code: 'no_api_key', message: 'Lägg in API-nyckeln först.' });
  }
  assert.equal(picker.loads, 0);
});

test('pickFolder: utan token ger not_connected', async () => {
  const picker = fakePicker(() => {});
  const { google } = setup({ stored: null, loadPicker: pickerLoader(picker) });
  await assert.rejects(google.pickFolder(API_KEY), { code: 'not_connected' });
});

test('pickFolder: vald mapp', async () => {
  const picker = fakePicker((s) => s.callback({ action: 'picked', docs: [{ id: FOLDER, name: 'Fakturor', extra: 1 }] }));
  const { google } = setup({ loadPicker: pickerLoader(picker) });
  assert.deepEqual(await google.pickFolder(API_KEY), { id: FOLDER, name: 'Fakturor' });
  const [settings] = picker.builders;
  assert.equal(settings.developerKey, API_KEY);
  assert.equal(settings.appId, 'test');
  assert.equal(settings.oauthToken, 'test-google-token');
  assert.equal(settings.locale, 'sv');
  assert.equal(settings.view, picker.views[0]);
  assert.equal(picker.views[0].viewId, 'folders');
  assert.deepEqual(picker.views[0].calls,
    { selectFolder: true, includeFolders: true, mimeTypes: 'application/vnd.google-apps.folder' });
});

test('pickFolder: avbruten ger null', async () => {
  const picker = fakePicker((s) => s.callback({ action: 'cancel' }));
  const { google } = setup({ loadPicker: pickerLoader(picker) });
  assert.equal(await google.pickFolder(API_KEY), null);
});

test('pickFolder: picked utan mapp och okända händelser ger null, loaded väntar på svaret', async () => {
  for (const action of ['picked', 'somethingElse', undefined]) {
    const picker = fakePicker((s) => s.callback({ action, docs: [] }));
    const { google } = setup({ loadPicker: pickerLoader(picker) });
    assert.equal(await google.pickFolder(API_KEY), null, String(action));
  }
  const picker = fakePicker((s) => {
    s.callback({ action: 'loaded' });
    s.callback({ action: 'picked', docs: [{ id: FOLDER, name: 'Fakturor' }] });
  });
  const { google } = setup({ loadPicker: pickerLoader(picker) });
  assert.deepEqual(await google.pickFolder(API_KEY), { id: FOLDER, name: 'Fakturor' });
});

test('pickFolder: öppnar väljaren direkt i klicket när skriptet redan är laddat', async () => {
  let opened = 0;
  const picker = fakePicker((s) => { opened += 1; s.callback({ action: 'cancel' }); });
  const { google } = setup({ loadPicker: pickerLoader(picker) });
  await google.pickFolder(API_KEY); // laddar
  const pending = google.pickFolder(API_KEY);
  assert.equal(opened, 2); // byggd synkront, ingen väntan
  await pending;
  assert.equal(picker.loads, 1);
});

test('pickFolder: skript som inte går att ladda ger unreachable, och nästa försök laddar igen', async (t) => {
  quietConsole(t);
  let loads = 0;
  const picker = fakePicker((s) => s.callback({ action: 'cancel' }));
  const { google } = setup({ loadPicker: async () => { loads += 1; if (loads === 1) throw new Error('nät'); return picker; } });
  await assert.rejects(google.pickFolder(API_KEY), { code: 'unreachable' });
  assert.equal(await google.pickFolder(API_KEY), null);
  assert.equal(loads, 2);
});

// ---- createFolder ----

test('createFolder: skapar en mapp i den valda mappen', async () => {
  const { google, calls } = setup({ handler: () => json(200, { id: 'N3wFolder_Id-01234' }) });
  assert.deepEqual(await google.createFolder(FOLDER, 'Underlag'), { id: 'N3wFolder_Id-01234' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.googleapis.com/drive/v3/files?fields=id');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-google-token');
  assert.deepEqual(JSON.parse(calls[0].body), { name: 'Underlag', mimeType: FOLDER_TYPE, parents: [FOLDER] });
});

test('createFolder: samma fel som en uppladdning', async () => {
  const { google } = setup({ handler: () => json(404, {}) });
  await assert.rejects(google.createFolder(FOLDER, 'Underlag'), { code: 'folder_missing' });
});
