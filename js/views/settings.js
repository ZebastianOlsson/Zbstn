// Inställningar: bolagets uppgifter, betalning och nästa fakturanummer, standardtimpris, Google Drive och säkerhetskopia.
// Efter en lyckad säkerhetskopia skickar vyn händelsen BACKUP_DONE_EVENT på window (detail: { lastBackupAt }),
// så att appens påminnelse försvinner utan omladdning.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { ApiError } from '../api.js';
import { priceField, parsePrice } from './price.js';
import { textValue, multilineValue, fieldText } from './fields.js';
import { BACKUP_TABLES, buildBackup, backupFileName, localDateOf } from '../core/backup.js';
import { parseDriveId } from '../core/expenses.js';
import { GoogleError } from '../google.js';

export const BACKUP_DONE_EVENT = 'zb:backup-done';

const PRICE_ERROR = 'Skriv timpriset i kronor, t.ex. 1 000.';
// Stabil sortering för sidhämtningen; company_settings saknar id.
const ORDER = { company_settings: 'owner_id', invoice_drive_files: 'invoice_id' };
const NO_BACKUP = 'Ingen kopia ännu.';

const NUMBER_ERROR = 'Fakturanumret måste vara 1 eller högre.';
const NUMBER_LOCKED = 'Nästa fakturanummer kan inte ändras efter att den första fakturan har utfärdats.';
const NUMBER_LOCKED_NOTE = 'Numret följer serien och kan inte ändras.';

// Fälten i korten Bolaget och Betalning. kind: 'text' (standard), 'multiline' (textruta) eller 'check'.
const COMPANY_FIELDS = [
  { column: 'name', label: 'Bolagets namn' },
  { column: 'org_number', label: 'Organisationsnummer' },
  { column: 'vat_number', label: 'Momsregistreringsnummer' },
  { column: 'address', label: 'Adress', kind: 'multiline' },
  { column: 'seat', label: 'Säte' },
  { column: 'f_tax_approved', label: 'Godkänd för F-skatt', kind: 'check' },
  { column: 'email', label: 'E-post', inputmode: 'email' },
  { column: 'phone', label: 'Telefon', inputmode: 'tel' },
];
const PAYMENT_FIELDS = [
  { column: 'bank_name', label: 'Bank' },
  { column: 'clearing_number', label: 'Clearingnummer', inputmode: 'numeric' },
  { column: 'account_number', label: 'Kontonummer', inputmode: 'numeric' },
  { column: 'bankgiro', label: 'Bankgiro' },
  { column: 'iban', label: 'IBAN' },
  { column: 'bic', label: 'BIC' },
  { column: 'invoice_footer', label: 'Sidfotstext på fakturan', kind: 'multiline' },
];

const DRIVE_GUIDE = 'https://github.com/ZebastianOlsson/Zbstn/blob/main/docs/google-drive.md';
const NOT_DRIVE = 'Det ser inte ut som en länk till Google Drive.';
const DRIVE_NOT_INSTALLED = 'Kör supabase/03_drive.sql i Supabase för att kunna spara Drive-länkarna.';
// Ett id utan länk måste vara minst så här långt: Drives id:n är längre, vanliga ord är kortare.
const MIN_BARE_ID = 25;
// Fälten i kortet Google Drive. Id:t sparas; fältet visar en länk byggd av id:t. wrongKind känner igen en länk
// till den andra sortens fil.
const DRIVE_FIELDS = [
  {
    column: 'google_sheet_id', label: 'Länk till kalkylarket', link: (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`,
    wrongKind: /\/folders\//, wrongText: 'Det här är en länk till en mapp, inte ett kalkylark.',
  },
  {
    column: 'receipts_folder_id', label: 'Länk till kvittomappen', link: (id) => `https://drive.google.com/drive/folders/${id}`,
    wrongKind: /\/spreadsheets\//, wrongText: 'Det här är en länk till ett kalkylark, inte en mapp.',
  },
];

const COLUMNS = ['default_hourly_rate_ore', 'last_backup_at', ...COMPANY_FIELDS.map((f) => f.column),
  ...PAYMENT_FIELDS.map((f) => f.column), 'next_invoice_number'];
// Läses för sig, så att resten av sidan fungerar innan 03_drive.sql har körts.
const DRIVE_COLUMNS = DRIVE_FIELDS.map((f) => f.column);

const backupText = (lastBackupAt) => (lastBackupAt ? `Senaste kopian: ${localDateOf(lastBackupAt)}` : NO_BACKUP);

/** ctx = { api, google, setLeaveGuard, today } */
export async function render(el, { api, google, setLeaveGuard, today }) {
  el.replaceChildren(h('h1', { class: 'zb-h2' }, 'Inställningar'));
  const [[settings], numbered, driveIds] = await Promise.all([
    api.selectAll('company_settings', `select=${COLUMNS.join(',')}&order=owner_id`),
    api.select('invoices', 'select=id&number=not.is.null&limit=1'),
    api.select('company_settings', `select=${DRIVE_COLUMNS.join(',')}`).then(
      (rows) => rows[0] ?? {},
      (err) => {
        console.error('Drive-länkarna kunde inte läsas', err);
        return null;
      }),
  ]);
  const values = settings ?? {};
  // Varje kort lägger till en funktion som svarar true när kortet har osparade ändringar.
  const unsaved = [];
  const company = detailsForm(api, unsaved, COMPANY_FIELDS, 'Spara bolagsuppgifter', 'Bolagsuppgifterna är sparade.', values);
  const payment = detailsForm(api, unsaved, PAYMENT_FIELDS, 'Spara betalningsuppgifter', 'Betalningsuppgifterna är sparade.', values);
  const number = numberPart(api, unsaved, values.next_invoice_number ?? 1, numbered.length > 0);
  el.append(
    card('installningar-bolaget', 'Bolaget', 'Uppgifterna står på dina fakturor.', company),
    card('installningar-betalning', 'Betalning', 'Så betalar kunden. Fyll i clearing- och kontonummer, bankgiro eller IBAN och BIC.',
      payment, number),
    rateCard(api, unsaved, values.default_hourly_rate_ore ?? null),
    driveCard(api, google, unsaved, driveIds),
    backupCard(api, today, values.last_backup_at ?? null));
  setLeaveGuard(() => unsaved.some((isUnsaved) => isUnsaved()));
}

let nextId = 0;

function card(id, title, intro, ...parts) {
  return h('section', { class: 'zb-card zb-settings__card', 'aria-labelledby': `${id}-rubrik` },
    h('h2', { class: 'zb-h3', id: `${id}-rubrik` }, title),
    h('p', { class: 'zb-body' }, intro),
    ...parts);
}

/** Ett inmatningsfält med etikett. Svarar { el, input, read(), show(value) }. */
function detailsField(f, value) {
  const id = `installningar-${f.column}-${nextId++}`;
  if (f.kind === 'check') {
    const input = h('input', { type: 'checkbox', id, name: f.column, checked: Boolean(value) });
    return {
      el: h('div', { class: 'zb-field zb-field--check' }, input, h('label', { for: id }, f.label)),
      input, read: () => input.checked, raw: () => input.checked, show: (v) => { input.checked = Boolean(v); },
    };
  }
  const multiline = f.kind === 'multiline';
  const input = multiline
    ? h('textarea', { id, name: f.column, rows: 3, value: fieldText(value) })
    : h('input', { type: 'text', id, name: f.column, inputmode: f.inputmode, value: fieldText(value) });
  return {
    el: h('div', { class: 'zb-field' }, h('label', { for: id }, f.label), input),
    input, read: () => (multiline ? multilineValue : textValue)(input.value), raw: () => input.value,
    show: (v) => { input.value = fieldText(v); },
  };
}

/**
 * Formulär för en grupp kolumner i company_settings. Sparar med upsert och skickar bara gruppens kolumner.
 * Tomma fält sparas som null.
 */
function detailsForm(api, unsaved, fields, buttonText, doneText, values) {
  const items = fields.map((f) => ({ f, ...detailsField(f, values[f.column] ?? null) }));
  let saved = Object.fromEntries(items.map(({ f, read }) => [f.column, read()]));
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, buttonText);
  const status = h('p', { class: 'zb-body zb-settings__status', role: 'status' });
  const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    status.textContent = '';
    const row = Object.fromEntries(items.map(({ f, read }) => [f.column, read()]));
    const sent = items.map(({ raw }) => raw());
    let rows;
    try {
      rows = await busy(button, () => api.upsert('company_settings', row));
    } catch (err) {
      return void showError(form, errorText(err)); // texten ligger kvar i fälten
    }
    const stored = rows?.[0] ?? {};
    saved = Object.fromEntries(items.map(({ f }) => [f.column, f.column in stored ? stored[f.column] : row[f.column]]));
    // Fälten visar det sparade, utom där ägaren hunnit skriva något nytt medan det sparades.
    items.forEach(({ f, raw, show }, i) => { if (raw() === sent[i]) show(saved[f.column]); });
    status.textContent = doneText;
  } },
  h('div', { class: 'zb-settings__fields' }, items.map((item) => item.el)),
  h('div', { class: 'zb-form__actions' }, button),
  status);
  unsaved.push(() => items.some(({ f, read }) => read() !== saved[f.column]));
  return form;
}

/** Nästa fakturanummer: ett eget formulär som sparar med RPC:n, eller bara text när numret följer serien. */
function numberPart(api, unsaved, next, locked) {
  const part = h('div', { class: 'zb-settings__sub' });
  let input = null;
  let savedText = String(next);

  function showLocked(number) {
    input = null;
    part.replaceChildren(
      h('div', { class: 'zb-field' },
        h('span', { class: 'zb-label' }, 'Nästa fakturanummer'),
        number == null ? null : h('span', { class: 'zb-body zb-settings__number' }, String(number))),
      h('p', { class: 'zb-body zb-settings__note' }, NUMBER_LOCKED_NOTE));
  }

  function showEditable() {
    const id = `installningar-nummer-${nextId++}`;
    const field = h('input', { type: 'text', id, name: 'next_invoice_number', inputmode: 'numeric', value: savedText });
    input = field;
    const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--ghost' }, 'Spara fakturanummer');
    const status = h('p', { class: 'zb-body zb-settings__status', role: 'status' });
    const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
      event.preventDefault();
      clearError(part);
      status.textContent = '';
      const text = field.value.trim();
      const number = /^[0-9]+$/.test(text) ? Number(text) : 0;
      if (!(number >= 1 && Number.isSafeInteger(number))) return void showError(part, NUMBER_ERROR);
      try {
        await busy(button, () => api.rpc('set_next_invoice_number', { p_number: number }));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ZB400' && err.message === NUMBER_LOCKED) {
          showLocked(await currentNumber(api));
        }
        return void showError(part, errorText(err)); // texten ligger kvar i fältet
      }
      savedText = String(number);
      if (field.value.trim() === text) field.value = savedText;
      status.textContent = 'Nästa fakturanummer är sparat.';
    } },
    h('div', { class: 'zb-field' }, h('label', { for: id }, 'Nästa fakturanummer'), field),
    h('p', { class: 'zb-body zb-settings__note' }, 'Kan ändras tills den första fakturan är utfärdad.'),
    h('div', { class: 'zb-form__actions' }, button),
    status);
    part.replaceChildren(form);
  }

  if (locked) showLocked(next);
  else showEditable();
  unsaved.push(() => input !== null && input.value.trim() !== savedText);
  return part;
}

/** Nästa fakturanummer som det är nu (fakturor kan ha utfärdats sedan sidan visades), eller null. */
async function currentNumber(api) {
  try {
    const [row] = await api.select('company_settings', 'select=next_invoice_number');
    return row?.next_invoice_number ?? null;
  } catch {
    return null;
  }
}

function rateCard(api, unsaved, savedRate) {
  let savedText = priceField(savedRate);
  const input = h('input', { type: 'text', id: 'installningar-timpris', name: 'rate', inputmode: 'decimal', value: savedText });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara timpris');
  const status = h('p', { class: 'zb-body zb-settings__status', role: 'status' });
  const form = h('form', { class: 'zb-form zb-card zb-settings__card', 'aria-labelledby': 'installningar-timpris-rubrik', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    status.textContent = '';
    const ore = parsePrice(input.value);
    if (ore == null) return void showError(form, PRICE_ERROR);
    let rows;
    try {
      rows = await busy(button, () => api.upsert('company_settings', { default_hourly_rate_ore: ore }));
    } catch (err) {
      return void showError(form, errorText(err)); // texten ligger kvar i fältet
    }
    savedText = priceField(rows?.[0]?.default_hourly_rate_ore ?? ore);
    input.value = savedText;
    status.textContent = 'Timpriset är sparat.';
  } },
  h('h2', { class: 'zb-h3', id: 'installningar-timpris-rubrik' }, 'Timpris'),
  h('p', { class: 'zb-body' }, 'Standardtimpriset förifylls när du lägger till en ny kund.'),
  h('div', { class: 'zb-field' }, h('label', { for: 'installningar-timpris' }, 'Standardtimpris (kr per timme)'), input),
  h('div', { class: 'zb-form__actions' }, button),
  status);
  unsaved.push(() => input.value.trim() !== savedText);
  return form;
}

/**
 * Fältets innehåll som Drive-id: { id } (null för ett tomt fält) eller { error } med meningen att visa.
 * En länk till fel sorts fil nekas, och ett id utan länk måste vara minst MIN_BARE_ID tecken.
 */
function readDriveField(f, text) {
  const value = text.trim();
  if (value === '') return { id: null };
  if (f.wrongKind.test(value)) return { error: f.wrongText };
  const id = parseDriveId(value);
  if (id === null || (id === value && id.length < MIN_BARE_ID)) return { error: NOT_DRIVE };
  return { id };
}

/**
 * Google Drive: anslutningen (Anslut Drive / Koppla från) och länkarna till kalkylarket och kvittomappen.
 * Länkarna sparas som Drive-id:n i company_settings. Ett tomt fält sparas som null.
 * values: de sparade id:na, eller null när de inte gick att läsa (03_drive.sql är inte körd).
 */
function driveCard(api, google, unsaved, values) {
  const connection = h('div', { class: 'zb-settings__connection', 'aria-live': 'polite' });

  function showConnection() {
    if (!google.isConfigured()) {
      connection.replaceChildren(h('p', { class: 'zb-body' }, 'Google-inloggningen är inte inställd än. ',
        h('a', { href: DRIVE_GUIDE, target: '_blank', rel: 'noopener' }, 'Se guiden'), '.'));
      return null;
    }
    let button;
    if (google.isConnected()) {
      button = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => {
        clearError(connection);
        google.disconnect();
        showConnection()?.focus();
      } }, 'Koppla från');
      connection.replaceChildren(h('div', { class: 'zb-form__actions' }, h('p', { class: 'zb-body' }, 'Drive är ansluten'), button));
    } else {
      button = h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: async () => {
        clearError(connection);
        try {
          await busy(button, () => google.connect(), 'Ansluter…');
        } catch (err) {
          return void showError(connection, err instanceof GoogleError ? err.message : errorText(err));
        }
        showConnection()?.focus();
      } }, 'Anslut Drive');
      connection.replaceChildren(h('div', { class: 'zb-form__actions' }, button));
      google.preload(); // så att Googles fönster kan öppnas direkt i klicket
    }
    return button;
  }

  const section = (...parts) => h('section', { class: 'zb-card zb-settings__card', 'aria-labelledby': 'installningar-drive-rubrik' },
    h('h2', { class: 'zb-h3', id: 'installningar-drive-rubrik' }, 'Google Drive'),
    h('p', { class: 'zb-body' },
      'Appen läser kostnaderna i kalkylarkets flik Kostnader och kvittona i kvittomappen. Den kan bara läsa, aldrig ändra något i din Drive.'),
    connection, ...parts);
  showConnection();
  if (!values) return section(h('p', { class: 'zb-body zb-settings__note' }, DRIVE_NOT_INSTALLED));

  const fieldLink = (f, id) => (id ? f.link(id) : '');
  const items = DRIVE_FIELDS.map((f) => {
    const id = `installningar-${f.column}-${nextId++}`;
    const input = h('input', { type: 'text', id, name: f.column, inputmode: 'url', autocomplete: 'off',
      value: fieldLink(f, values[f.column] ?? null) });
    return { f, input, el: h('div', { class: 'zb-field' }, h('label', { for: id }, f.label), input) };
  });
  let saved = Object.fromEntries(items.map(({ f }) => [f.column, values[f.column] ?? null]));

  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara');
  const status = h('p', { class: 'zb-body zb-settings__status', role: 'status' });
  const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    status.textContent = '';
    const read = items.map(({ f, input }) => readDriveField(f, input.value));
    const failed = read.find((r) => r.error);
    if (failed) return void showError(form, failed.error);
    const row = Object.fromEntries(items.map(({ f }, i) => [f.column, read[i].id]));
    const sent = items.map(({ input }) => input.value);
    let rows;
    try {
      rows = await busy(button, () => api.upsert('company_settings', row));
    } catch (err) {
      return void showError(form, errorText(err)); // texten ligger kvar i fälten
    }
    const stored = rows?.[0] ?? {};
    saved = Object.fromEntries(items.map(({ f }) => [f.column, f.column in stored ? stored[f.column] : row[f.column]]));
    // Fälten visar länkarna till det sparade, utom där ägaren hunnit skriva något nytt medan det sparades.
    items.forEach(({ f, input }, i) => { if (input.value === sent[i]) input.value = fieldLink(f, saved[f.column]); });
    status.textContent = 'Drive-länkarna är sparade.';
  } },
  h('div', { class: 'zb-settings__fields' }, items.map((item) => item.el)),
  h('div', { class: 'zb-form__actions' }, button),
  status);
  unsaved.push(() => items.some(({ f, input }) => readDriveField(f, input.value).id !== saved[f.column]));
  return section(form);
}

function backupCard(api, today, lastBackupAt) {
  const text = h('p', { class: 'zb-body', role: 'status' }, backupText(lastBackupAt));
  const button = h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Ladda ned säkerhetskopia');
  const card = h('section', { class: 'zb-card zb-settings__card', 'aria-labelledby': 'installningar-kopia-rubrik' },
    h('h2', { class: 'zb-h3', id: 'installningar-kopia-rubrik' }, 'Säkerhetskopia'),
    h('p', { class: 'zb-body' }, 'Hela databasen sparas som en JSON-fil på din dator.'),
    text, h('div', { class: 'zb-form__actions' }, button));

  /** Hela förloppet under en spärrad knapp. Svarar { nowIso } eller { nowIso, saveError } när bara datumet misslyckades. */
  async function backup() {
    // 1. Hämta allt. Misslyckas något anrop kastas felet och ingenting laddas ned.
    const tables = {};
    for (const name of BACKUP_TABLES) tables[name] = await api.selectAll(name, `select=*&order=${ORDER[name] ?? 'id'}`);
    // 2. Ladda ned filen.
    const nowIso = new Date().toISOString();
    download(JSON.stringify(buildBackup(tables, nowIso), null, 2), backupFileName(today));
    // 3. Spara datumet. Filen är redan nedladdad om det misslyckas.
    try {
      await api.upsert('company_settings', { last_backup_at: nowIso });
    } catch (err) {
      return { nowIso, saveError: err };
    }
    return { nowIso };
  }

  button.addEventListener('click', async () => {
    clearError(card);
    let result;
    try {
      result = await busy(button, backup, 'Hämtar…');
    } catch (err) {
      return void showError(card, errorText(err));
    }
    if (result.saveError) {
      return void showError(card, `Säkerhetskopian är nedladdad, men datumet kunde inte sparas: ${errorText(result.saveError)}`);
    }
    text.textContent = backupText(result.nowIso);
    window.dispatchEvent(new CustomEvent(BACKUP_DONE_EVENT, { detail: { lastBackupAt: result.nowIso } }));
  });
  return card;
}

function download(content, fileName) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = h('a', { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
