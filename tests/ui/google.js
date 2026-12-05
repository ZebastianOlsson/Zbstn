// Påhittad Google för gränssnittstesterna. Harnessen skickar hit alla anrop till Googles adresser:
// - accounts.google.com/gsi/client: ett påhittat inloggningsskript (window.google.accounts.oauth2).
//   requestAccessToken hämtar svaret från accounts.google.com/fake/token, så att varje inloggning
//   registreras och svaret kan ändras mitt i ett test. revoke anropar oauth2.googleapis.com/revoke.
// - sheets.googleapis.com och www.googleapis.com/drive/v3/files: svar från testets funktioner.
// Inga riktiga id:n: bara påhittade värden som 'AbC_123-xyzAbC_123-xyz'.

export const FAKE_GOOGLE_TOKEN = 'test-google-token';
export const FAKE_GOOGLE_SCOPES =
  'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly';

const HOSTS = new Set(['accounts.google.com', 'oauth2.googleapis.com', 'sheets.googleapis.com', 'www.googleapis.com']);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

const GIS_SCRIPT = `(() => {
  const fake = (window.__zbFakeGoogle = { clients: [] });
  window.google = { accounts: { oauth2: {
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
  } } };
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

/**
 * options (kan också ändras på det returnerade objektet under testet):
 * - token: svaret till inloggningens callback (standard access_token 'test-google-token', expires_in 3600 och
 *   båda behörigheterna), t.ex. { error: 'access_denied' }, eller en sträng som blir error_callback({ type }):
 *   'popup_closed' (stängt fönster) eller 'popup_failed_to_open' (blockerat fönster).
 * - sheets(req) och drive(req): svar { status = 200, json } på anrop till Sheets och Drive. Kastar de avbryts
 *   anropet som ett nätfel. Standard: tom flik och tom mapp.
 * requests: varje anrop till Google, { method, url, host, path, headers }.
 */
export function createFakeGoogle({ token, sheets, drive } = {}) {
  const fake = {
    requests: [],
    token: token ?? { access_token: FAKE_GOOGLE_TOKEN, expires_in: 3600, scope: FAKE_GOOGLE_SCOPES, token_type: 'Bearer' },
    sheets: sheets ?? (() => ({ json: { values: [] } })),
    drive: drive ?? driveTree({}),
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
      headers: request.headers(),
    };
    fake.requests.push(req);

    if (url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client') {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/javascript' }, body: GIS_SCRIPT });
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
    return route.fulfill({ status: 404, headers: CORS, body: '' });
  }

  return fake;
}
