// Tidrapporten: snabbinmatning överst, månadslista per vecka och redigering direkt på raden.
import { h, busy, showError, clearError, errorText, confirmDialog } from '../ui.js';
import { checkHours, hoursError, formatHours, parseIsoDate, monthName, weekdayShort, addMonths } from '../core/format.js';
import { summarize, fetchRange, groupMonth, summaryText } from '../core/timeReport.js';
import { weekLabel } from '../core/weeks.js';
import { normalizeNotes, notesSummary, mergeNotes } from '../core/notes.js';
import { TIME_SELECT, toTimeRow, projectOptions, projectLabel, monthParam, isLockedRow } from '../timeData.js';
import { billingLabel } from '../core/invoice.js';
import { entryState } from '../core/dashboard.js';

const LAST_PROJECT_KEY = 'zb.lastProject';
const UNBILLED = 'ofakturerad';
const DATE_ERROR = 'Skriv datumet som ÅÅÅÅ-MM-DD.';
const PROJECT_ERROR = 'Välj ett projekt.';
const DISCARD_QUESTION = 'Raden du redigerar har ändringar som inte är sparade. Vill du slänga dem?';
const DISCARD_OPTIONS = { confirmText: 'Släng ändringarna', cancelText: 'Fortsätt redigera' };
const EDITING_ERROR = 'Spara eller avbryt redigeringen av raden först.';
const GONE_ERROR = 'Posten finns inte längre. Spara igen.';
const EDITED_GONE = 'Posten finns inte längre.';
const LOCKED_ERROR = 'Posten har hunnit faktureras och kan inte ändras. Spara igen.';
const LOCKED_NOTE = 'Den är fakturerad och kan inte ändras.';
const LOCKED_TITLE = 'Fakturerad tid kan inte ändras.';

/**
 * Det som skrivits i snabbinmatningen. Ligger kvar i modulen när sidan ritas om, t.ex. vid byte av månad
 * eller kund, så att inget av det ägaren skrivit försvinner. date är null tills ägaren själv ändrat datumet.
 */
const draft = { date: null, projectId: null, hours: '', notes: '' };

let nextId = 0;

function field(label, input, className = 'zb-field') {
  const id = `tid-${nextId++}`;
  input.id = id;
  return h('div', { class: className }, h('label', { for: id }, label), input);
}

function textInput(name, value, attrs = {}) {
  return h('input', { type: 'text', name, value, autocomplete: 'off', ...attrs });
}

function projectSelect(choices, selected) {
  const select = h('select', { name: 'project' },
    h('option', { value: '' }, 'Välj projekt'),
    choices.map((o) => h('option', { value: o.id }, o.label)));
  select.value = selected == null ? '' : String(selected);
  return select;
}

/** Timmar för ett inmatningsfält: 450 → "7,5". */
const hoursField = (minutes) => formatHours(minutes).replace(/ h$/, '');

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const highestId = (rows) => rows.reduce((a, b) => (b.id > a.id ? b : a));

/** Ctrl+Enter (eller Cmd+Enter) skickar formuläret. */
function submitOnCtrlEnter(event) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.currentTarget.requestSubmit();
  }
}

/**
 * Läser och kontrollerar fälten. Returnerar { error } eller { value } med det som skickas till databasen.
 * @param {Set<number>} projectIds projekten som får väljas
 */
function readEntry({ date, project, hours, notes }, projectIds) {
  const iso = parseIsoDate(date.value);
  if (!iso) return { error: DATE_ERROR };
  const projectId = Number(project.value);
  if (project.value === '' || !projectIds.has(projectId)) return { error: PROJECT_ERROR };
  const checked = checkHours(hours.value);
  if (checked.status !== 'ok') return { error: hoursError(checked.status) };
  return { value: { date: iso, project_id: projectId, minutes: checked.minutes, notes: normalizeNotes(notes.value) } };
}

function readLastProject() {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

function saveLastProject(id) {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, String(id));
  } catch {
    // Förvalet är en bekvämlighet; utan lagring väljer ägaren projektet själv.
  }
}

/** ctx = { api, navigate, setLeaveGuard, params: { m?, kund?, status? }, today } */
export async function render(el, { api, navigate, setLeaveGuard, params, today }) {
  const { year, month } = monthParam(params.m, today);
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const range = fetchRange(year, month);

  const [customers, projects] = await Promise.all([
    api.select('customers', 'select=id,name,is_active&order=name'),
    api.select('projects', 'select=id,customer_id,name,is_active&order=name'),
  ]);
  const options = projectOptions(customers, projects);
  const kund = customers.some((c) => String(c.id) === params.kund) ? params.kund : '';
  // status=ofakturerad visar bara tid utan faktura; allt annat betyder alla.
  const visa = params.status === UNBILLED ? UNBILLED : '';

  /** rows: alla tidposter i fetchRange (utan kundfilter). editor: den rad som redigeras, eller null. */
  const state = { rows: [], loaded: false, editor: null };

  // ---- Snabbinmatning ----

  const quick = buildQuickForm();

  function buildQuickForm() {
    const ids = new Set(options.map((o) => String(o.id)));
    const remembered = [draft.projectId, readLastProject()].find((v) => v != null && ids.has(v));
    const selected = remembered ?? (options.length === 1 ? options[0].id : null);

    const fields = {
      date: textInput('date', draft.date ?? today, { inputmode: 'numeric', placeholder: 'ÅÅÅÅ-MM-DD' }),
      project: projectSelect(options, selected),
      hours: textInput('hours', draft.hours, { inputmode: 'decimal' }),
      notes: h('textarea', { name: 'notes', rows: 3, value: draft.notes }),
    };
    const save = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara dag');
    const question = h('div', { class: 'zb-time__duplicate', role: 'status', hidden: true });
    const isBusy = () => [save, ...question.querySelectorAll('button')].some((b) => b.disabled);

    const form = h('form', {
      class: 'zb-form zb-card zb-time__quick', 'aria-label': 'Ny tid',
      onkeydown: submitOnCtrlEnter,
      oninput: (event) => {
        if (event.target === fields.date) draft.date = fields.date.value;
        draft.projectId = fields.project.value || null;
        draft.hours = fields.hours.value;
        draft.notes = fields.notes.value;
        hideQuestion();
      },
      onsubmit: async (event) => {
        event.preventDefault();
        if (isBusy()) return;
        clearError(form);
        hideQuestion();
        const entry = readEntry(fields, new Set(options.map((o) => o.id)));
        if (entry.error) return void showError(form, entry.error);
        let existing;
        try {
          existing = await busy(save, async () => {
            const same = await sameDay(entry.value.date, entry.value.project_id);
            if (same.length === 0) await api.insert('time_entries', entry.value);
            return same;
          });
        } catch (err) {
          return void showError(form, errorText(err));
        }
        if (existing.length > 0) askDuplicate(entry.value, existing);
        else saved(entry.value);
      },
    },
    h('div', { class: 'zb-time__fields' },
      field('Datum', fields.date),
      field('Projekt', fields.project, 'zb-field zb-time__projectfield'),
      field('Timmar', fields.hours),
      field('Anteckningar', fields.notes, 'zb-field zb-time__notesfield')),
    options.length === 0 && h('p', { class: 'zb-small' },
      'Lägg först till en kund under ', h('a', { href: '#/kunder' }, 'Kunder'), '.'),
    h('div', { class: 'zb-form__actions zb-time__actions' },
      save, h('span', { class: 'zb-small zb-time__hint' }, 'Ctrl+Enter')),
    question);

    function hideQuestion() {
      if (isBusy()) return;
      question.hidden = true;
      question.replaceChildren();
    }

    /** "Det finns redan …": lägg ihop med posten med högst id, eller spara en ny post ändå. */
    function askDuplicate(entry, existing) {
      const total = existing.reduce((sum, r) => sum + r.minutes, 0);
      const shown = highestId(existing);
      const label = projectLabel(shown.customerName, shown.projectName);
      /**
       * write svarar 'saved', 'editing' (raden har osparade ändringar), 'gone' (posten finns inte längre) eller
       * 'locked' (posten har fakturerats).
       */
      const choose = (button, write) => async () => {
        if (isBusy()) return;
        clearError(form);
        let outcome;
        try {
          outcome = await busy(button, write);
        } catch (err) {
          return void showError(form, errorText(err));
        }
        if (outcome === 'editing') return void showError(form, EDITING_ERROR);
        if (outcome === 'gone' || outcome === 'locked') {
          hideQuestion();
          return void showError(form, outcome === 'gone' ? GONE_ERROR : LOCKED_ERROR);
        }
        saved(entry);
      };
      const merge = h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Lägg ihop');
      const separate = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' }, 'Spara separat');
      merge.addEventListener('click', choose(merge, () => mergeInto(entry)));
      separate.addEventListener('click', choose(separate, async () => {
        await api.insert('time_entries', entry);
        return 'saved';
      }));
      // Fakturerad tid kan inte ändras, så den läggs aldrig ihop med; finns bara sådan kan posten bara sparas separat.
      const mergeable = existing.some((r) => !isLockedRow(r));
      const text = `Det finns redan ${formatHours(total)} för ${label} ${entry.date}.`;
      question.replaceChildren(
        h('p', { class: 'zb-small' }, mergeable ? text : `${text} ${LOCKED_NOTE}`),
        h('div', { class: 'zb-form__actions' }, mergeable && merge, separate));
      question.hidden = false;
    }

    /**
     * Lägger ihop med posten som har högst id för samma dag och projekt, bland dem som inte är fakturerade. Posten
     * hämtas på nytt vid klicket, så att summan bygger på dess värden just nu (den kan ha redigerats, tagits bort
     * eller fakturerats medan frågan visades). En rad med osparade ändringar i redigeringen läggs inte ihop,
     * eftersom ändringarna annars skulle skriva över summan. En öppen redigering utan ändringar stängs.
     */
    async function mergeInto(entry) {
      const current = await sameDayInDatabase(entry.date, entry.project_id);
      if (current.length === 0) return 'gone';
      const open = current.filter((r) => !isLockedRow(r));
      if (open.length === 0) return 'locked';
      const target = highestId(open);
      if (state.editor?.id === target.id) {
        if (state.editor.dirty()) return 'editing';
        state.editor = null;
        drawList();
      }
      const rows = await api.update('time_entries', `id=eq.${target.id}`, {
        minutes: target.minutes + entry.minutes, notes: mergeNotes(target.notes, entry.notes),
      });
      return rows.length > 0 ? 'saved' : 'gone';
    }

    /** Efter lyckat sparande: timmar och anteckningar töms, datum och projekt ligger kvar. */
    function saved(entry) {
      saveLastProject(entry.project_id);
      fields.hours.value = '';
      fields.notes.value = '';
      draft.hours = '';
      draft.notes = '';
      hideQuestion();
      fields.hours.focus();
      reloadList();
    }

    return {
      form,
      focus: () => fields.hours.focus(),
      hasText: () => fields.hours.value.trim() !== '' || fields.notes.value.trim() !== '',
    };
  }

  /** Poster för samma datum och projekt: ur listan om datumet ligger i det som hämtats, annars från databasen. */
  async function sameDay(date, projectId) {
    if (state.loaded && date >= range.from && date <= range.to) {
      return state.rows.filter((r) => r.date === date && r.projectId === projectId);
    }
    return sameDayInDatabase(date, projectId);
  }

  async function sameDayInDatabase(date, projectId) {
    const rows = await api.select('time_entries', `${TIME_SELECT}&date=eq.${date}&project_id=eq.${projectId}&order=id.desc`);
    return rows.map(toTimeRow);
  }

  // ---- Månadslistan ----

  const monthLabel = `${monthName(month)} ${year}`;
  const shiftMonth = (n) => addMonths(`${monthKey}-01`, n).slice(0, 7);

  /** Byter månad, kund eller visning i adressen. Osparade ändringar i en öppen rad släpps bara om ägaren säger ja. */
  async function goTo(m, customer, nextStatus) {
    if (!(await mayDiscardEditor())) return false;
    const query = new URLSearchParams({ m });
    if (customer) query.set('kund', customer);
    if (nextStatus) query.set('status', nextStatus);
    navigate(`#/tid?${query}`);
    return true;
  }

  const filter = h('select', { name: 'kund', onchange: async () => {
    if (!(await goTo(monthKey, filter.value, visa))) filter.value = kund;
  } },
  h('option', { value: '' }, 'Alla'),
  customers.map((c) => h('option', { value: c.id }, c.name)));
  filter.value = kund;

  const show = h('select', { name: 'status', onchange: async () => {
    if (!(await goTo(monthKey, kund, show.value))) show.value = visa;
  } },
  h('option', { value: '' }, 'Alla'),
  h('option', { value: UNBILLED }, 'Ofakturerad'));
  show.value = visa;

  const summary = h('p', { class: 'zb-small zb-time__summary' });
  const status = h('div', { class: 'zb-time__status' });
  const body = h('div', { class: 'zb-time__weeks' });
  const list = h('section', { class: 'zb-time__list', 'aria-label': 'Månadslista', 'data-state': 'loading' },
    h('div', { class: 'zb-time__head' },
      h('div', { class: 'zb-time__month' },
        h('button', { type: 'button', class: 'zb-btn zb-btn--ghost zb-time__step', 'aria-label': 'Föregående månad',
          onclick: () => goTo(shiftMonth(-1), kund, visa) }, '◂'),
        h('h2', { class: 'zb-h3 zb-time__title' }, capitalize(monthLabel)),
        h('button', { type: 'button', class: 'zb-btn zb-btn--ghost zb-time__step', 'aria-label': 'Nästa månad',
          onclick: () => goTo(shiftMonth(1), kund, visa) }, '▸')),
      field('Kund', filter, 'zb-field zb-time__filter'),
      field('Visa', show, 'zb-field zb-time__filter'),
      summary),
    status,
    body);

  let loadCount = 0;

  /** Hämtar månadens poster (sida för sida) och ritar listan. En öppen redigering ligger kvar. */
  async function reloadList() {
    const current = ++loadCount;
    try {
      const raw = await api.selectAll('time_entries',
        `${TIME_SELECT}&date=gte.${range.from}&date=lte.${range.to}&order=date.desc,id.desc`);
      if (current !== loadCount) return;
      state.rows = raw.map(toTimeRow);
      state.loaded = true;
      clearError(status);
      drawList();
      list.dataset.state = 'ready';
    } catch (err) {
      if (current !== loadCount) return;
      state.loaded = false;
      summary.textContent = '';
      body.replaceChildren(...(state.editor ? [state.editor.form] : []));
      showError(status, errorText(err));
      list.dataset.state = 'error';
    }
  }

  function drawList() {
    const visible = state.rows.filter((r) => (!kund || String(r.customerId) === kund)
      && (visa !== UNBILLED || entryState(r.invoiceId, r.invoiceStatus) === 'unbilled'));
    summary.textContent = summaryText(summarize(visible.filter((r) => r.date.startsWith(monthKey))));
    const weeks = groupMonth(visible, year, month);
    if (weeks.length === 0) {
      body.replaceChildren(h('p', { class: 'zb-body zb-time__empty' },
        visa === UNBILLED ? `Ingen ofakturerad tid i ${monthLabel}.` : `Ingen tid i ${monthLabel}.`));
    } else {
      body.replaceChildren(...weeks.map(drawWeek));
    }
    // Raden som redigeras finns inte längre i listan: redigeringen ligger kvar överst.
    if (state.editor && !state.editor.form.isConnected) body.prepend(state.editor.form);
  }

  function drawWeek(w) {
    return h('section', { class: 'zb-time__week', 'aria-label': weekLabel(w.week) },
      h('div', { class: 'zb-time__weekhead' },
        h('span', { class: 'zb-time__weeklabel' }, weekLabel(w.week)),
        h('span', { class: 'zb-time__weeksum' }, formatHours(w.monthMinutes)),
        w.fullWeekMinutes != null
          && h('span', { class: 'zb-time__fullweek' }, `(hela veckan ${formatHours(w.fullWeekMinutes)})`)),
      h('ul', { class: 'zb-time__rows' },
        w.days.flatMap((day) => day.entries.map((row) => h('li', {}, drawRow(row))))));
  }

  function drawRow(row) {
    const locked = isLockedRow(row);
    const editor = state.editor;
    if (editor?.id === row.id) {
      // En redigering utan ändringar följer med nya värden; med ändringar ligger den kvar orörd (sparas den
      // efter att tiden fakturerats visar databasen varför det inte går). En rad som blivit låst stängs.
      if (!editor.dirty()) state.editor = locked ? null : buildEditor(row);
      if (state.editor) return state.editor.form;
    }
    const cells = [
      h('span', { class: 'zb-time__date' }, row.date),
      h('span', { class: 'zb-time__weekday' }, weekdayShort(row.date)),
      h('span', { class: 'zb-time__customer' }, row.customerName),
      h('span', { class: 'zb-time__hours' }, formatHours(row.minutes)),
      h('span', { class: 'zb-time__notes' }, notesSummary(row.notes, 80)),
    ];
    // Fakturerad tid kan inte redigeras eller tas bort, så den låsta raden är ingen knapp.
    const main = locked
      ? h('div', { class: 'zb-time__row zb-time__row--locked', 'data-id': row.id, title: LOCKED_TITLE }, cells)
      : h('button', { type: 'button', class: 'zb-time__row', 'data-id': row.id, onclick: () => openEditor(row) }, cells);
    return h('div', { class: 'zb-time__entry' }, main, billing(row));
  }

  /** Faktureringsstatus: Ej fakturerad, länken Utkast eller länken Faktura N. */
  function billing(row) {
    if (row.invoiceId == null) return h('span', { class: 'zb-time__billing' }, billingLabel(null));
    const draft = row.invoiceStatus === 'draft';
    const text = draft ? billingLabel('draft') : `Faktura ${row.invoiceNumber ?? ''}`.trim();
    return h('span', { class: 'zb-time__billing' },
      h('a', { href: `#/fakturor/${row.invoiceId}`, title: billingLabel(draft ? 'draft' : 'issued') }, text));
  }

  // ---- Redigering på raden ----

  async function mayDiscardEditor() {
    if (!state.editor?.dirty()) return true;
    const ok = await confirmDialog(DISCARD_QUESTION, DISCARD_OPTIONS);
    if (!ok) state.editor?.focus();
    return ok;
  }

  async function openEditor(row) {
    if (state.editor?.id === row.id || isLockedRow(row)) return;
    if (!(await mayDiscardEditor())) return;
    state.editor = buildEditor(row);
    drawList();
    state.editor.focus();
  }

  function closeEditor(id) {
    state.editor = null;
    drawList();
    body.querySelector(`.zb-time__row[data-id="${id}"]`)?.focus();
  }

  function buildEditor(row) {
    // En rad vars projekt blivit inaktivt behåller det som val.
    const choices = options.some((o) => o.id === row.projectId) ? options
      : [...options, { id: row.projectId, customerId: row.customerId, label: projectLabel(row.customerName, row.projectName) }];
    const fields = {
      date: textInput('date', row.date, { inputmode: 'numeric', placeholder: 'ÅÅÅÅ-MM-DD' }),
      project: projectSelect(choices, row.projectId),
      hours: textInput('hours', hoursField(row.minutes), { inputmode: 'decimal' }),
      notes: h('textarea', { name: 'notes', rows: 3, value: row.notes }),
    };
    const snapshot = () => JSON.stringify(Object.values(fields).map((f) => f.value));
    const initial = snapshot();

    const save = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara');
    const remove = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' }, 'Ta bort');
    const cancel = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => closeEditor(row.id) }, 'Avbryt');
    const isBusy = () => save.disabled || remove.disabled;

    /** Efter sparande eller borttagning: redigeringen stängs och listan laddas om. */
    function done() {
      if (state.editor?.form === form) state.editor = null;
      return reloadList();
    }

    remove.addEventListener('click', async () => {
      if (isBusy()) return;
      clearError(form);
      const question = `Ta bort ${formatHours(row.minutes)} för ${projectLabel(row.customerName, row.projectName)} ${row.date}?`;
      if (!(await confirmDialog(question, { confirmText: 'Ta bort' }))) return;
      try {
        await busy(remove, () => api.remove('time_entries', `id=eq.${row.id}`), 'Tar bort…');
      } catch (err) {
        return void showError(form, errorText(err));
      }
      done();
    });

    const form = h('form', {
      class: 'zb-form zb-card zb-time__editor', 'aria-label': 'Redigera tid',
      onkeydown: submitOnCtrlEnter,
      onsubmit: async (event) => {
        event.preventDefault();
        if (isBusy()) return;
        clearError(form);
        const entry = readEntry(fields, new Set(choices.map((o) => o.id)));
        if (entry.error) return void showError(form, entry.error);
        let rows;
        try {
          rows = await busy(save, () => api.update('time_entries', `id=eq.${row.id}`, entry.value));
        } catch (err) {
          return void showError(form, errorText(err));
        }
        // Posten har tagits bort någon annanstans: redigeringen ligger kvar med texten.
        if (rows.length === 0) return void showError(form, EDITED_GONE);
        done();
      },
    },
    h('div', { class: 'zb-time__fields' },
      field('Datum', fields.date),
      field('Projekt', fields.project, 'zb-field zb-time__projectfield'),
      field('Timmar', fields.hours),
      field('Anteckningar', fields.notes, 'zb-field zb-time__notesfield')),
    h('div', { class: 'zb-form__actions' }, save, remove, cancel));

    return { id: row.id, form, dirty: () => snapshot() !== initial, focus: () => fields.hours.focus() };
  }

  // Snabbinmatningens text behålls i draft när Tid ritas om, så den räknas bara när sidan lämnas.
  setLeaveGuard((target) => Boolean(state.editor?.dirty()) || (target?.path !== '/tid' && quick.hasText()));
  el.replaceChildren(h('div', { class: 'zb-time' }, h('h1', { class: 'zb-h2' }, 'Tid'), quick.form, list));
  quick.focus();
  await reloadList();
}
