// Tunn klient mot Supabase: inloggning, tabeller (PostgREST), RPC och lagring.
// Anropen görs med fetch. Alla fel blir ApiError med en svensk mening.

export const MESSAGES = {
  network: 'Kunde inte nå databasen. Kontrollera uppkopplingen och försök igen.',
  generic: 'Något gick fel. Försök igen.',
  signedOut: 'Du har loggats ut. Logga in igen.',
  badLogin: 'Fel e-post eller lösenord.',
};

const SESSION_KEY = 'zb.session';
const REFRESH_MARGIN_MS = 60_000;
const PAGE_SIZE = 1000;
// Svar där Supabase avvisar refresh token (t.ex. invalid_grant, refresh_token_not_found): då loggas ägaren ut.
const REJECTED_REFRESH = new Set([400, 401, 403]);

export class ApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * @typedef {{ accessToken: string, refreshToken: string, expiresAt: number, userId: string }} Session
 * expiresAt är unixtid i sekunder, som Supabases expires_at.
 */

/**
 * @param {{ url: string, key: string, storage?: Storage, fetch?: typeof fetch, now?: () => number }} options
 */
export function createApi({ url, key, storage = globalThis.localStorage, fetch = globalThis.fetch, now = () => Date.now() }) {
  const base = url.replace(/\/+$/, '');
  const signedOutListeners = new Set();
  let refreshing = null;

  // ---- Session ----

  function session() {
    try {
      const value = JSON.parse(storage.getItem(SESSION_KEY));
      return value && value.accessToken && value.refreshToken ? value : null;
    } catch {
      return null;
    }
  }

  function saveSession(body) {
    const value = {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: body.expires_at ?? Math.floor(now() / 1000) + body.expires_in,
      userId: body.user?.id ?? session()?.userId ?? null,
    };
    storage.setItem(SESSION_KEY, JSON.stringify(value));
    return value;
  }

  /** voluntary: ägaren loggade ut själv (Logga ut). Annars avvisades sessionen, t.ex. efter utloggning på en annan enhet. */
  function endSession(voluntary) {
    storage.removeItem(SESSION_KEY);
    for (const cb of [...signedOutListeners]) cb({ voluntary });
  }

  /** cb({ voluntary }) anropas när sessionen tar slut. */
  function onSignedOut(cb) {
    signedOutListeners.add(cb);
    return () => signedOutListeners.delete(cb);
  }

  function signedOutError() {
    endSession(false);
    return new ApiError(MESSAGES.signedOut, { status: 401 });
  }

  // ---- Nät ----

  /** Gör ett anrop och returnerar { status, ok, body }. Kastar bara när nätet inte svarar. */
  async function send(path, { method = 'GET', headers = {}, body } = {}, bearer) {
    let response;
    try {
      response = await fetch(base + path, {
        method, body, headers: { apikey: key, Authorization: `Bearer ${bearer}`, ...headers },
      });
    } catch (err) {
      console.error('Supabase gick inte att nå', method, path, err);
      throw new ApiError(MESSAGES.network);
    }
    const text = await response.text().catch(() => '');
    let parsed = null;
    if (text) {
      try { parsed = JSON.parse(text); } catch { parsed = text; }
    }
    return { status: response.status, ok: response.ok, body: parsed };
  }

  function failure({ status, body }, path) {
    const code = body && typeof body === 'object' ? body.code ?? null : null;
    if (code === 'ZB400') return new ApiError(body.message, { status, code });
    console.error('Supabase svarade med fel', status, path, body);
    return new ApiError(MESSAGES.generic, { status, code });
  }

  function jsonInit(method, data, headers = {}) {
    return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) };
  }

  async function refreshNow() {
    const current = session();
    if (!current) throw signedOutError();
    const res = await send('/auth/v1/token?grant_type=refresh_token',
      jsonInit('POST', { refresh_token: current.refreshToken }), key);
    if (REJECTED_REFRESH.has(res.status)) {
      console.error('Sessionen kunde inte förnyas', res.status, res.body);
      throw signedOutError();
    }
    // Tillfälliga fel (5xx, 429): sessionen ligger kvar så att inget av det ägaren skrivit försvinner.
    if (!res.ok) throw failure(res, '/auth/v1/token?grant_type=refresh_token');
    return saveSession(res.body);
  }

  /** Förnyar sessionen. Samtidiga anrop delar på samma förnyelse. */
  function refresh() {
    refreshing ??= refreshNow().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function freshSession() {
    if (refreshing) return refreshing;
    const current = session();
    if (!current) throw signedOutError();
    if (current.expiresAt * 1000 - now() < REFRESH_MARGIN_MS) return refresh();
    return current;
  }

  /** Anrop med inloggning: 401 ger en förnyelse och ett nytt försök. */
  async function authed(path, init) {
    let res = await send(path, init, (await freshSession()).accessToken);
    if (res.status === 401) res = await send(path, init, (await refresh()).accessToken);
    return res;
  }

  async function request(path, init) {
    const res = await authed(path, init);
    if (!res.ok) throw failure(res, path);
    return res.body;
  }

  // ---- Inloggning ----

  async function signIn(email, password) {
    const res = await send('/auth/v1/token?grant_type=password', jsonInit('POST', { email, password }), key);
    if (!res.ok) {
      const b = res.body && typeof res.body === 'object' ? res.body : {};
      const wrongCredentials = res.status === 400
        && [b.error, b.code, b.error_code].some((c) => c === 'invalid_grant' || c === 'invalid_credentials');
      if (wrongCredentials) throw new ApiError(MESSAGES.badLogin, { status: res.status, code: 'invalid_credentials' });
      throw failure(res, '/auth/v1/token');
    }
    return saveSession(res.body);
  }

  /**
   * Loggar ut lokalt direkt. Utloggningen hos Supabase är ett försök som får misslyckas. scope=local loggar bara
   * ut den här sessionen; standard (global) skulle logga ut ägarens andra enheter och flikar mitt i arbetet.
   */
  async function signOut() {
    const current = session();
    endSession(true);
    if (!current) return;
    try {
      await send('/auth/v1/logout?scope=local', { method: 'POST' }, current.accessToken);
    } catch {
      // Sessionen är redan borta lokalt.
    }
  }

  // ---- Tabeller och funktioner ----

  const rest = (table, query) => `/rest/v1/${table}${query ? `?${query}` : ''}`;
  const representation = { Prefer: 'return=representation' };

  /** query är en PostgREST-frågesträng, t.ex. 'select=*&date=gte.2026-11-01&order=date.desc'. */
  function select(table, query = '') {
    return request(rest(table, query));
  }

  /** Hämtar alla rader sida för sida (PostgREST lämnar som mest 1 000 per anrop). Ange en stabil order. */
  async function selectAll(table, query = '') {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await select(table, [query, `limit=${PAGE_SIZE}&offset=${offset}`].filter(Boolean).join('&'));
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  }

  function insert(table, rowOrRows) {
    return request(rest(table), jsonInit('POST', rowOrRows, representation));
  }

  /** Infogar raden eller slår ihop den med den som redan finns (konflikt på primärnyckeln). Skicka aldrig owner_id. */
  function upsert(table, row) {
    return request(rest(table), jsonInit('POST', row, { Prefer: 'return=representation,resolution=merge-duplicates' }));
  }

  function update(table, filter, patch) {
    return request(rest(table, filter), jsonInit('PATCH', patch, representation));
  }

  function remove(table, filter) {
    return request(rest(table, filter), { method: 'DELETE', headers: representation });
  }

  function rpc(fn, args = {}) {
    return request(`/rest/v1/rpc/${fn}`, jsonInit('POST', args));
  }

  // ---- Lagring ----

  const objectPath = (bucket, path) => [bucket, ...path.split('/')].map(encodeURIComponent).join('/');

  /** Laddar upp en ny fil. En fil som redan finns räknas som lyckad: { alreadyExists: true }. */
  async function upload(bucket, path, blob, contentType) {
    const apiPath = `/storage/v1/object/${objectPath(bucket, path)}`;
    const res = await authed(apiPath, {
      method: 'POST', body: blob, headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
    });
    if (res.ok) return { alreadyExists: false };
    const b = res.body && typeof res.body === 'object' ? res.body : {};
    const duplicate = res.status === 409 || String(b.statusCode) === '409'
      || /Duplicate/i.test(`${b.error ?? ''} ${b.message ?? ''}`);
    if (duplicate) return { alreadyExists: true };
    throw failure(res, apiPath);
  }

  async function signedUrl(bucket, path, seconds) {
    const body = await request(`/storage/v1/object/sign/${objectPath(bucket, path)}`,
      jsonInit('POST', { expiresIn: seconds }));
    return `${base}/storage/v1${body.signedURL}`;
  }

  return {
    signIn, signOut, session, onSignedOut,
    select, selectAll, insert, upsert, update, remove, rpc,
    upload, signedUrl,
  };
}
