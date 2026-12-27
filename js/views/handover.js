// Underlag till redovisningskonsulten: välj period, se siffrorna och det som behöver kontrolleras, och spara allt som en ny mapp i
// Drive. Innehållet räknas i core/handover.js och sparas av handoverDrive.js. Mappen som underlagen läggs i väljs här och
// är ihågkommen i webbläsaren.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { formatKronor } from '../core/format.js';
import { buildHandover, customPeriod } from '../core/handover.js';
import { fiscalYearOf, fiscalYearsUntil } from '../core/fiscalYear.js';
import { vatBoxes } from '../core/vat.js';
import { loadExpenses } from '../expenseData.js';
import { readFiscalSetting } from '../fiscalData.js';
import { readDriveTargets } from '../driveSave.js';
import { GoogleError } from '../google.js';
import { HandoverError, saveHandover } from '../handoverDrive.js';
import { driveState } from './driveState.js';

const FOLDER_KEY = 'zb.handoverFolder';
const CUSTOM = 'egen';
const INTRO = 'Samlar periodens fakturor, kostnader och moms i en ny mapp i Drive, som du kan dela med din redovisningskonsult.';
const folderUrl = (id) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
const driveLink = (id, text) => h('a', { href: folderUrl(id), target: '_blank', rel: 'noopener' }, text);

function rememberedFolder() {
  try {
    const value = JSON.parse(localStorage.getItem(FOLDER_KEY));
    return typeof value?.id === 'string' && typeof value.name === 'string' ? { id: value.id, name: value.name } : null;
  } catch {
    return null;
  }
}

/** Det äldsta året som behövs i listan när kalenderår gäller. */
const firstYear = (dates, today) => Number(dates.reduce((min, d) => (typeof d === 'string' && d < min ? d : min), today).slice(0, 4));

export async function render(el, ctx) {
  const { api, google, today } = ctx;
  const body = h('div', { class: 'zb-exp__body' }, h('p', { class: 'zb-body', role: 'status' }, 'Läser fakturor och kostnader…'));
  const root = h('div', { class: 'zb-dash zb-handover', 'data-state': 'loading' },
    h('h1', { class: 'zb-h2' }, 'Underlag till redovisningen'), h('p', { class: 'zb-body zb-handover__intro' }, INTRO), body);
  el.replaceChildren(root);

  let reads = 0;
  let choice = null; // vald period, behålls när Drive läses om
  let dates = { from: '', to: '' };

  async function load() {
    const mine = ++reads;
    let data;
    let expenses;
    try {
      const [invoices, fiscal, targets, [company]] = await Promise.all([
        api.selectAll('invoice_list', 'select=*&order=id'), readFiscalSetting(api), readDriveTargets(api),
        api.select('company_settings', 'select=name,org_number'),
      ]);
      data = { invoices, setting: fiscal.setting, apiKey: targets?.apiKey ?? null, company: company ?? {} };
    } catch (err) {
      if (mine !== reads || !root.isConnected) return;
      const retry = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => busy(retry, load, 'Läser…') }, 'Försök igen');
      body.replaceChildren(h('div', { class: 'zb-error', role: 'alert' }, `Fakturorna gick inte att hämta. ${errorText(err)} `, retry));
      root.dataset.state = 'error';
      return;
    }
    try {
      expenses = await loadExpenses(api, google, today);
    } catch (err) {
      console.error('Kostnaderna gick inte att läsa', err);
      expenses = { status: 'failed' };
    }
    if (mine !== reads || !root.isConnected) return;
    if (expenses.status !== 'ok') {
      body.replaceChildren(h('div', { class: 'zb-card zb-dash__drive' }, driveState(expenses, {
        google, reload: load, connectText: 'Anslut Drive för att läsa kostnaderna och spara underlaget.',
      })));
      root.dataset.state = 'drive';
      return;
    }
    draw({ ...data, ...expenses });
    root.dataset.state = 'ready';
  }

  function draw(data) {
    const allDates = [...data.invoices.map((inv) => inv.invoice_date), ...data.rows.map((r) => r.date)];
    const last = allDates.reduce((max, d) => (typeof d === 'string' && d > max ? d : max), today);
    const years = fiscalYearsUntil(data.setting, last, firstYear(allDates, today)).reverse();
    if (choice !== CUSTOM && !years.some((y) => String(y.endYear) === choice)) choice = String(fiscalYearOf(data.setting, today).endYear);

    const select = h('select', { id: 'underlag-period', onchange: () => { choice = select.value; showPeriod(); } },
      years.map((y) => h('option', { value: String(y.endYear) }, y.label)), h('option', { value: CUSTOM }, 'Egen period'));
    select.value = choice;
    const dateField = (key, label) => {
      const input = h('input', { type: 'date', id: `underlag-${key}`, oninput: () => { dates[key] = input.value; showPeriod(); } });
      input.value = dates[key];
      return h('div', { class: 'zb-field' }, h('label', { for: input.id }, label), input);
    };
    const custom = [dateField('from', 'Från'), dateField('to', 'Till')];
    const reload = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => busy(reload, load, 'Läser…') }, 'Läs om från Drive');
    const preview = h('div', { class: 'zb-exp__body' });
    body.replaceChildren(h('div', { class: 'zb-exp__toolbar zb-handover__toolbar' },
      h('div', { class: 'zb-field' }, h('label', { for: select.id }, 'Period'), select), ...custom, reload), preview);

    function showPeriod() {
      const own = choice === CUSTOM;
      for (const field of custom) field.hidden = !own;
      const period = own ? customPeriod(dates.from, dates.to) : years.find((y) => String(y.endYear) === choice);
      if (period === null) {
        const text = dates.from && dates.to ? 'Välj ett slut som inte ligger före starten.' : 'Välj första och sista dagen.';
        return void preview.replaceChildren(h('p', { class: 'zb-body', role: 'status' }, text));
      }
      const handover = buildHandover({ ...data, period, today });
      preview.replaceChildren(...[numbers(handover), checksList(handover.checks), saveBox(handover, data)].filter(Boolean));
    }
    showPeriod();
  }

  function numbers({ result, vat, invoices, costs }) {
    const box49 = vatBoxes(vat).at(-1);
    const sum = (label, detail, ore) => h('div', { class: 'zb-handover__sum' },
      h('dt', {}, label, detail ? h('span', { class: 'zb-small zb-dash__sub' }, detail) : null), h('dd', { class: 'zb-num' }, formatKronor(ore)));
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}, exkl. moms`;
    return h('section', { class: 'zb-card zb-handover__card', 'aria-labelledby': 'underlag-siffror' },
      h('h2', { class: 'zb-h3', id: 'underlag-siffror' }, 'I perioden'),
      h('dl', { class: 'zb-handover__sums' },
        sum('Fakturerat', count(invoices.length, 'faktura', 'fakturor'), result.revenueOre),
        sum('Kostnader', count(costs.length, 'kostnad', 'kostnader'), result.costOre),
        sum('Resultat', 'före skatt', result.resultOre),
        sum(box49.label, null, box49.ore)));
  }

  function checksList(checks) {
    if (checks.length === 0) return null;
    return h('section', { class: 'zb-dash__section zb-handover__checks', 'aria-labelledby': 'underlag-kontroll' },
      h('h2', { class: 'zb-h3', id: 'underlag-kontroll' }, 'Bra att veta innan du skapar'),
      h('ul', { class: 'zb-exp__fixlist' }, checks.map((text) => h('li', {}, text))));
  }

  function saveBox(handover, { apiKey, company }) {
    let folder = rememberedFolder();
    const status = h('div', { class: 'zb-body', role: 'status' });
    const folderName = h('span', { class: 'zb-body' });
    const pick = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' });
    const create = h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Skapa underlag i Drive');
    const card = h('section', { class: 'zb-card zb-handover__card', 'aria-labelledby': 'underlag-spara' },
      h('h2', { class: 'zb-h3', id: 'underlag-spara' }, 'Spara i Drive'),
      h('p', { class: 'zb-body' }, 'Mappen får en sammanfattning som PDF, listor över fakturor, kostnader och moms, och fakturorna som PDF. '
        + 'Kvittona ligger kvar där de är; kostnadslistan länkar till dem.'),
      h('div', { class: 'zb-handover__folder' }, h('span', { class: 'zb-label' }, 'Läggs i'), folderName,
        apiKey === null
          ? h('p', { class: 'zb-body' }, 'API-nyckeln för mappväljaren saknas. Lägg in den i ', h('a', { href: '#/installningar' }, 'Inställningar'), '.')
          : pick),
      h('div', { class: 'zb-form__actions' }, create), status);

    const show = () => {
      folderName.replaceChildren(folder ? driveLink(folder.id, folder.name) : 'Ingen mapp vald');
      pick.textContent = folder ? 'Byt mapp' : 'Välj mapp';
      create.disabled = folder === null;
    };
    show();

    pick.addEventListener('click', async () => {
      clearError(card);
      let picked;
      try {
        picked = await busy(pick, async () => {
          if (!google.isConnected()) await google.connect();
          return google.pickFolder(apiKey);
        }, 'Väljer…');
      } catch (err) {
        return void showError(card, err instanceof GoogleError ? err.message : errorText(err));
      }
      if (picked) {
        folder = picked;
        localStorage.setItem(FOLDER_KEY, JSON.stringify(folder));
      }
      show();
    });

    create.addEventListener('click', async () => {
      clearError(card);
      status.replaceChildren();
      pick.disabled = true;
      try {
        const saved = await busy(create, async () => {
          if (!google.isConnected()) await google.connect();
          return saveHandover(api, google, {
            parentId: folder.id, handover, company, onProgress: (n, total) => { create.textContent = `Sparar ${n} av ${total}…`; },
          });
        }, 'Hämtar fakturorna…');
        status.replaceChildren(`${saved.files} filer är sparade i ${saved.name}. `, driveLink(saved.folderId, 'Öppna mappen i Drive'));
      } catch (err) {
        const known = err instanceof HandoverError || err instanceof GoogleError;
        const box = showError(card, known ? err.message : errorText(err));
        if (err.folderId) box.append(' ', driveLink(err.folderId, 'Öppna den ofullständiga mappen'), ' och ta bort den innan du försöker igen.');
      } finally {
        pick.disabled = false;
      }
    });
    return card;
  }

  await load();
}
