// Påhittad Google för gränssnittstesterna. Harnessen skickar hit alla anrop till Googles adresser:
// - accounts.google.com/gsi/client: ett påhittat inloggningsskript (window.google.accounts.oauth2).
//   requestAccessToken hämtar svaret från accounts.google.com/fake/token, så att varje inloggning
//   registreras och svaret kan ändras mitt i ett test. revoke anropar oauth2.googleapis.com/revoke.
// - apis.google.com/js/api.js: ett påhittat gapi.load och google.picker (DocsView, ViewId, PickerBuilder, Action).
//   Byggarens inställningar sparas i window.__zbFakeGoogle.pickers; setVisible(true) hämtar svaret från
//   apis.google.com/fake/picker och anropar byggarens callback med PICKED eller CANCEL.
// - sheets.googleapis.com, www.googleapis.com/drive/v3/files och www.googleapis.com/upload/drive/v3/files:
//   svar från testets funktioner.
// Inga riktiga id:n: bara påhittade värden som 'AbC_123-xyzAbC_123-xyz'.

export const FAKE_GOOGLE_TOKEN = 'test-google-token';
export const FAKE_GOOGLE_SCOPES =
  'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly '
  + 'https://www.googleapis.com/auth/drive.file';

const HOSTS = new Set(['accounts.google.com', 'apis.google.com', 'oauth2.googleapis.com', 'sheets.googleapis.com', 'www.googleapis.com']);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

const GIS_SCRIPT = `(() => {
  const fake = (window.__zbFakeGoogle ||= { clients: [], pickers: [] });
  window.google = Object.assign(window.google || {}, { accounts: { oauth2: {
    initTokenClient(config) {
      fake.clients.push({ client_id: config.client_id, scope: config.scope });
      return {
        requestAccessToken() {
          const query = new URLSearchParams({ client_id: config.client_id, scope: config.scope });
          fetch('https://accounts.google.com/fake/token?' + query).then((r) => r.json()).then((reply) => {
            if (reply.popupError) config.error_callback && config.error_callback({ type: reply.popupError });
            else config.callback(reply.response);
          });
        },
      };
    },
    revoke(token, done) {
      fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token), { method: 'POST' })
        .then(() => done && done({ successful: true }));
    },
  } } });
})();
`;

const PICKER_SCRIPT = `(() => {
  const fake = (window.__zbFakeGoogle ||= { clients: [], pickers: [] });
  const picker = {
    ViewId: { FOLDERS: 'folders' },
    Action: { PICKED: 'picked', CANCEL: 'cancel' },
    DocsView: class {
      constructor(viewId) { this.viewId = viewId; }
      setSelectFolderEnabled(v) { this.selectFolderEnabled = v; return this; }
      setIncludeFolders(v) { this.includeFolders = v; return this; }
      setMimeTypes(v) { this.mimeTypes = v; return this; }
    },
    PickerBuilder: class {
      constructor() { this.settings = {}; }
      addView(v) { this.settings.view = { ...v }; return this; }
      setOAuthToken(v) { this.settings.oauthToken = v; return this; }
      setDeveloperKey(v) { this.settings.developerKey = v; return this; }
      setAppId(v) { this.settings.appId = v; return this; }
      setLocale(v) { this.settings.locale = v; return this; }
      setCallback(v) { this.callback = v; return this; }
      build() {
        fake.pickers.push(this.settings);
        return { setVisible: (visible) => {
          if (!visible) return;
          fetch('https://apis.google.com/fake/picker').then((r) => r.json()).then((reply) => {
            this.callback(reply.picked
              ? { action: picker.Action.PICKED, docs: [{ id: reply.picked.id, name: reply.picked.name }] }
              : { action: picker.Action.CANCEL });
          });
        } };
      }
    },
  };
  window.gapi = { load(name, options) {
    const done = typeof options === 'function' ? options : options.callback;
    window.google = Object.assign(window.google || {}, { picker });
    done();
  } };
})();
`;

/**
 * Svar på Drives filista från ett påhittat mappträd: { [mappens id]: [{ id, name, mimeType, webViewLink }] }.
 * En mapp som saknas i trädet är tom. Allt kommer på en sida.
 */
export function driveTree(folders) {
  return (req) => {
    const parent = /^'([^']+)' in parents/.exec(new URL(req.url).searchParams.get('q') ?? '')?.[1];
    return { json: { files: folders[parent] ?? [] } };
  };
}

const DEFAULT_PICKED = { id: 'Fold3r_Id-0123456789', name: 'Fakturor' };

/**
 * options (kan också ändras på det returnerade objektet under testet):
 * - token: svaret till inloggningens callback (standard access_token 'test-google-token', expires_in 3600 och
 *   båda behörigheterna), t.ex. { error: 'access_denied' }, eller en sträng som blir error_callback({ type }):
 *   'popup_closed' (stängt fönster) eller 'popup_failed_to_open' (blockerat fönster).
 * - sheets(req) och drive(req): svar { status = 200, json } på anrop till Sheets och Drive. Kastar de avbryts
 *   anropet som ett nätfel. Standard: tom flik och tom mapp.
 * - picker: mappen väljaren svarar med, { id, name }, eller null om ägaren avbryter. Standard: { id:
 *   'Fold3r_Id-0123456789', name: 'Fakturor' }.
 * - upload(req) → { status, json }: svar på uppladdning (POST www.googleapis.com/upload/drive/v3/files).
 *   Standard: { json: { id: 'F1le_Id-0123456789' } }. req.bytes är kroppen som Buffer.
 * requests: varje anrop till Google, { method, url, host, path, headers, bytes }.
 */
export function createFakeGoogle({ token, sheets, drive, picker = DEFAULT_PICKED, upload } = {}) {
  const fake = {
    requests: [],
    token: token ?? { access_token: FAKE_GOOGLE_TOKEN, expires_in: 3600, scope: FAKE_GOOGLE_SCOPES, token_type: 'Bearer' },
    sheets: sheets ?? (() => ({ json: { values: [] } })),
    drive: drive ?? driveTree({}),
    picker,
    upload: upload ?? (() => ({ json: { id: 'F1le_Id-0123456789' } })),
    handles: (url) => HOSTS.has(url.hostname),
    handle,
  };

  async function reply(route, fn, req) {
    let answer;
    try {
      answer = await fn(req);
    } catch {
      return route.abort('failed');
    }
    const { status = 200, json } = answer ?? {};
    return route.fulfill({
      status, headers: { ...CORS, 'Content-Type': 'application/json' },
      body: json === undefined ? '' : JSON.stringify(json),
    });
  }

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const req = {
      method: request.method(), url: url.href, host: url.hostname, path: url.pathname + url.search,
      headers: request.headers(), bytes: request.postDataBuffer(),
    };
    fake.requests.push(req);

    if (url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client') {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/javascript' }, body: GIS_SCRIPT });
    }
    if (url.hostname === 'apis.google.com' && url.pathname === '/js/api.js') {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/javascript' }, body: PICKER_SCRIPT });
    }
    if (url.hostname === 'apis.google.com' && url.pathname === '/fake/picker') {
      return reply(route, () => ({ json: { picked: fake.picker } }), req);
    }
    if (url.hostname === 'accounts.google.com' && url.pathname === '/fake/token') {
      const body = typeof fake.token === 'string' ? { popupError: fake.token } : { response: fake.token };
      return reply(route, () => ({ json: body }), req);
    }
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') {
      return reply(route, () => ({ json: {} }), req);
    }
    if (url.hostname === 'sheets.googleapis.com') return reply(route, fake.sheets, req);
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/files') return reply(route, fake.drive, req);
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/upload/drive/v3/files') {
      return reply(route, fake.upload, req);
    }
    return route.fulfill({ status: 404, headers: CORS, body: '' });
  }

  return fake;
}
