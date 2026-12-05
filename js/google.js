// Drive-anslutningen: Googles inloggning (Google Identity Services) och två läsande anrop, ett mot Sheets
// och ett mot Drive. Appen kan bara läsa: behörigheterna är spreadsheets.readonly och drive.metadata.readonly.
// Åtkomsttoken sparas bara i sessionStorage (nyckeln zb.google) och används tills den går ut. Ingen
// refresh-token, och token hamnar aldrig i localStorage, databasen eller loggar.
// Vyerna får en instans som ctx.google (se app.js).

export const GOOGLE_SCOPES =
  'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly';

const GIS_URL = 'https://accounts.google.com/gsi/client';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const STORAGE_KEY = 'zb.google';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const GOOGLE_TYPE_PREFIX = 'application/vnd.google-apps.';
const MAX_DEPTH = 5; // undermappar som läses under kvittomappen
const MARGIN_MS = 60_000; // en token som går ut inom en minut räknas som utgången
const POPUP_ERRORS = new Set(['popup_closed', 'popup_failed_to_open']);

const MESSAGES = {
  not_connected: 'Anslut Drive för att se kostnader.',
  expired: 'Anslut Drive igen.',
  denied: 'Google nekade åtkomst. Anslut Drive igen och godkänn läsning.',
  popup: 'Google-fönstret stängdes eller blockerades. Försök igen.',
  not_found: 'Arket eller mappen hittades inte. Kontrollera länkarna i Inställningar.',
  missing_tab: 'Fliken Kostnader finns inte i arket.',
  unreachable: 'Det gick inte att nå Google Drive.',
};

/** Fel från Drive-anslutningen. code är en av nycklarna i MESSAGES, message en svensk mening att visa. */
export class GoogleError extends Error {
  constructor(code) {
    super(MESSAGES[code]);
    this.name = 'GoogleError';
    this.code = code;
  }
}

/** Laddar Googles inloggningsskript i sidan och svarar med window.google. */
function loadGisScript() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_URL;
    script.async = true;
    script.onload = () => (window.google?.accounts?.oauth2
      ? resolve(window.google)
      : reject(new Error('Googles inloggningsskript saknar accounts.oauth2')));
    script.onerror = () => {
      script.remove();
      reject(new Error('Googles inloggningsskript gick inte att ladda'));
    };
    document.head.append(script);
  });
}

/**
 * @param {{ clientId: string, storage?: Storage, fetch?: typeof fetch, now?: () => number,
 *   loadGis?: () => Promise<any> }} options
 * now svarar i millisekunder. loadGis svarar med Googles skriptobjekt (window.google); testerna byter ut det.
 * Token sparas som { accessToken, expiresAt }, där expiresAt är millisekunder som now().
 */
export function createGoogle({
  clientId, storage = globalThis.sessionStorage, fetch = globalThis.fetch, now = Date.now, loadGis = loadGisScript,
}) {
  let gis = null; // det laddade skriptet
  let loading = null; // pågående laddning

  // ---- Token ----

  function stored() {
    try {
      const value = JSON.parse(storage.getItem(STORAGE_KEY));
      return value && typeof value.accessToken === 'string' && Number.isFinite(value.expiresAt) ? value : null;
    } catch {
      return null;
    }
  }

  function validToken() {
    const token = stored();
    return token && token.expiresAt - now() > MARGIN_MS ? token : null;
  }

  const isConfigured = () => Boolean(clientId);
  const isConnected = () => validToken() !== null;

  // ---- Inloggning ----

  /** Laddar skriptet en gång. Misslyckas laddningen görs ett nytt försök nästa gång. */
  function loadOnce() {
    if (gis) return Promise.resolve(gis);
    loading ??= Promise.resolve().then(loadGis).then(
      (loaded) => {
        gis = loaded;
        return loaded;
      },
      (err) => {
        loading = null;
        console.error('Googles inloggning gick inte att ladda', err);
        throw new GoogleError('unreachable');
      },
    );
    return loading;
  }

  /** Laddar inloggningsskriptet i förväg, så att connect() kan öppna Googles fönster direkt i klicket. */
  function preload() {
    if (!isConfigured()) return Promise.resolve();
    return loadOnce().then(() => undefined, () => undefined);
  }

  function grantedAll(response) {
    if (typeof response.scope !== 'string') return true;
    const granted = response.scope.split(' ');
    return GOOGLE_SCOPES.split(' ').every((scope) => granted.includes(scope));
  }

  /** Öppnar Googles fönster. Anropas synkront när skriptet redan är laddat, så att webbläsaren tillåter fönstret. */
  function requestToken(loaded) {
    return new Promise((resolve, reject) => {
      const client = loaded.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_SCOPES,
        callback: (response) => {
          if (!response || response.error || !response.access_token || !grantedAll(response)) {
            reject(new GoogleError('denied'));
            return;
          }
          // Google ger alltid expires_in (sekunder); utan det antas en timme.
          const seconds = Number(response.expires_in) > 0 ? Number(response.expires_in) : 3600;
          storage.setItem(STORAGE_KEY, JSON.stringify({ accessToken: response.access_token, expiresAt: now() + seconds * 1000 }));
          resolve();
        },
        // Fönstret stängdes eller blockerades: popup. Andra fel innan ägaren svarat: denied.
        error_callback: (error) => reject(new GoogleError(POPUP_ERRORS.has(error?.type) ? 'popup' : 'denied')),
      });
      client.requestAccessToken();
    });
  }

  /** Ska anropas från ett klick. Svarar när token är sparad; kastar GoogleError ('denied', 'popup' eller 'unreachable'). */
  function connect() {
    if (!isConfigured()) return Promise.reject(new GoogleError('not_connected'));
    if (gis) return requestToken(gis);
    return loadOnce().then(requestToken);
  }

  /**
   * Tar bort token direkt och återkallar den sedan hos Google, så att den inte går att använda ens om den
   * kopierats. Skriptet laddas vid behov (t.ex. efter en omladdning). Svarar alltid utan fel: går Google
   * inte att nå är token ändå borta här.
   */
  function disconnect() {
    const token = stored();
    storage.removeItem(STORAGE_KEY);
    if (!token || !isConfigured()) return Promise.resolve();
    return loadOnce()
      .then((loaded) => loaded.accounts.oauth2.revoke(token.accessToken, () => {}))
      .catch(() => {});
  }

  // ---- Läsning ----

  async function get(url) {
    const token = validToken();
    if (!token) throw new GoogleError('not_connected');
    let response;
    try {
      response = await fetch(url, { headers: { Authorization: `Bearer ${token.accessToken}` } });
    } catch (err) {
      console.error('Google gick inte att nå', err);
      throw new GoogleError('unreachable');
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body && typeof body === 'object') return body;
    if (response.status === 401) {
      storage.removeItem(STORAGE_KEY);
      throw new GoogleError('expired');
    }
    if (response.status === 403) throw new GoogleError('denied');
    if (response.status === 404) throw new GoogleError('not_found');
    if (response.status === 400 && String(body?.error?.message ?? '').includes('Unable to parse range')) {
      throw new GoogleError('missing_tab');
    }
    console.error('Google svarade med fel', response.status);
    throw new GoogleError('unreachable');
  }

  /** Flikens värden utan formatering (tal som tal, datum som datumtal), rad för rad. */
  async function readSheet(sheetId, tab) {
    const range = encodeURIComponent(`'${tab.replaceAll("'", "''")}'!A:Z`);
    const body = await get(`${SHEETS_URL}/${encodeURIComponent(sheetId)}/values/${range}`
      + '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
    return body.values ?? [];
  }

  /** Alla sidor med det som ligger direkt i mappen (inte i papperskorgen). */
  async function listChildren(folderId) {
    const items = [];
    let pageToken = null;
    do {
      const params = [
        ['q', `'${folderId}' in parents and trashed=false`],
        ['fields', 'nextPageToken,files(id,name,mimeType,webViewLink)'],
        ['pageSize', '1000'],
        ...(pageToken ? [['pageToken', pageToken]] : []),
      ];
      const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
      const body = await get(`${DRIVE_FILES_URL}?${query}`);
      items.push(...(body.files ?? []));
      pageToken = body.nextPageToken ?? null;
    } while (pageToken);
    return items;
  }

  /**
   * Uppladdade filer i mappen och dess undermappar (högst MAX_DEPTH nivåer ned), som
   * DriveFile = { id, name, mimeType, folderPath, webViewLink }. folderPath är '' i mappen själv och
   * t.ex. 'Fixade' eller 'Fixade/2026' i undermappar. Mappar och Google-dokument ingår inte.
   */
  async function listFolderTree(folderId) {
    const files = [];
    const seen = new Set([folderId]);
    async function walk(id, folderPath, depth) {
      const items = await listChildren(id);
      const subfolders = [];
      for (const item of items) {
        if (item.mimeType === FOLDER_TYPE) {
          if (depth < MAX_DEPTH && !seen.has(item.id)) {
            seen.add(item.id);
            subfolders.push(item);
          }
        } else if (!String(item.mimeType).startsWith(GOOGLE_TYPE_PREFIX)) {
          files.push({ id: item.id, name: item.name, mimeType: item.mimeType, folderPath, webViewLink: item.webViewLink });
        }
      }
      await Promise.all(subfolders.map((f) => walk(f.id, folderPath ? `${folderPath}/${f.name}` : f.name, depth + 1)));
    }
    await walk(folderId, '', 0);
    return files;
  }

  return { isConfigured, isConnected, preload, connect, disconnect, readSheet, listFolderTree };
}
