// Inställningar: standardtimpris och säkerhetskopia.
// Efter en lyckad säkerhetskopia skickar vyn händelsen BACKUP_DONE_EVENT på window (detail: { lastBackupAt }),
// så att appens påminnelse försvinner utan omladdning.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { parseKronor, formatKronor } from '../core/format.js';
import { BACKUP_TABLES, buildBackup, backupFileName, localDateOf } from '../core/backup.js';

export const BACKUP_DONE_EVENT = 'zb:backup-done';

const PRICE_ERROR = 'Skriv timpriset i kronor, t.ex. 1 000.';
// Stabil sortering för sidhämtningen; company_settings saknar id.
const ORDER = { company_settings: 'owner_id' };
const NO_BACKUP = 'Ingen kopia ännu.';

/** Kronor för ett inmatningsfält: "1 250" för hela kronor, annars "1 250,50". */
function priceField(ore) {
  if (ore == null) return '';
  return formatKronor(ore).replace(/ /g, ' ').replace(/,00 kr$/, '').replace(/ kr$/, '');
}

const backupText = (lastBackupAt) => (lastBackupAt ? `Senaste kopian: ${localDateOf(lastBackupAt)}` : NO_BACKUP);

/** ctx = { api, setLeaveGuard, today } */
export async function render(el, { api, setLeaveGuard, today }) {
  el.replaceChildren(h('h1', { class: 'zb-h2' }, 'Inställningar'));
  const [settings] = await api.selectAll('company_settings', 'select=default_hourly_rate_ore,last_backup_at&order=owner_id');
  el.append(rateCard(api, setLeaveGuard, settings?.default_hourly_rate_ore ?? null),
    backupCard(api, today, settings?.last_backup_at ?? null));
}

function rateCard(api, setLeaveGuard, savedRate) {
  let savedText = priceField(savedRate);
  const input = h('input', { type: 'text', id: 'installningar-timpris', name: 'rate', inputmode: 'decimal', value: savedText });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara timpris');
  const status = h('p', { class: 'zb-body zb-settings__status', role: 'status' });
  const form = h('form', { class: 'zb-form zb-card zb-settings__card', 'aria-labelledby': 'installningar-timpris-rubrik', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    status.textContent = '';
    const ore = parseKronor(input.value);
    if (ore == null || ore <= 0) return void showError(form, PRICE_ERROR);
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
  setLeaveGuard(() => input.value.trim() !== savedText);
  return form;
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
