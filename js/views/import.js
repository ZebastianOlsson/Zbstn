// Import av dagbok: klistra in, förhandsgranska och rätta, välj kund och projekt per månad och importera allt i
// ett anrop. Förhandsgranskningen byggs en gång och uppdateras sedan på plats, så att fokus och det ägaren skrivit
// i tabellen ligger kvar.
import { h, busy, showError, clearError, errorText, confirmDialog } from '../ui.js';
import { ApiError } from '../api.js';
import { parseDiary, withDateText, withHoursText, FLAG } from '../core/diary.js';
import {
  validateImport, CHOICE_NONE, CHOICE_NEW, flagSeverity, flagLabel, flagMessage, hasError, isIncluded, hasTarget,
  needsProject, isBlocked, importTotals, defaultProjectId,
} from '../core/importCheck.js';
import { serializeNotes } from '../core/notes.js';
import { monthName, formatHours } from '../core/format.js';
import { looksLikeSheetPaste, parseSheetPaste } from '../core/sheetPaste.js';
import { loadDiary } from '../diaryData.js';
import { driveState } from './driveState.js';

const DEFAULT_PROJECT = 'Löpande';
const NO_DAYS = 'Hittade inga dagar att importera. Varje dag ska börja med ett datum, t.ex. 2026-10-01.';
const FIX_ERRORS = 'Rätta raderna med fel eller ta bort krysset.';
const TEXT_CHANGED = 'Texten har ändrats. Klicka på Förhandsgranska igen.';
const NOTHING_CHOSEN = 'Kryssa i minst en dag.';
const FOUND_EXISTING = 'Det finns redan tid för några av datumen. Kontrollera raderna och importera igen.';
const DISCARD_QUESTION = 'Du har ändrat i förhandsgranskningen. Läser du in texten på nytt försvinner ändringarna.';
const DISCARD_OPTIONS = { confirmText: 'Läs in på nytt', cancelText: 'Behåll ändringarna' };
const SHEET_HINT = 'Du kan också klistra in rader från kalkylarket (Datum, Kund, Timmar, Anteckningar och Status).';
const NO_SHEET_ROWS = 'Inga rader med datum hittades i det inklistrade.';
const STATUS_MISSING = 'Kolumnen Status saknades – kontrollera själv att ingen dag redan är fakturerad.';
const DRIVE_SOURCE = 'Dagbok från Drive'; // source_text för dagar som hämtats från arket i stället för klistrats in
const NO_NEW_DAYS = 'Alla dagar i dagboken finns redan i appen.';
const EMPTY_TAB = 'Fliken Dagbok har inga dagar än.';
const KEPT_PREVIEW = 'Förhandsgranskningen behölls. Hämta igen för att läsa in dagboken.';
const NOT_CONFIGURED = 'Välj kalkylarket med fliken Dagbok i ';
const plural = (n, one, many) => (n === 1 ? one : many);
const needsTarget = (what) => `Välj kund och projekt för ${what}.`;

/** Texten i rutan. Ligger kvar i modulen när sidan ritas om (t.ex. efter en ny inloggning) tills den importerats. */
const draft = { text: '' };

let nextId = 0;

/** Kalkylarksrader eller dagbok. Den enda platsen som väljer tolkare. */
const parseInput = (text) => (looksLikeSheetPaste(text) ? parseSheetPaste(text) : parseDiary(text));

function field(label, input) {
  const id = `import-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field' }, h('label', { for: id }, label), input);
}

const rowKey = (row) => `${row.sectionIndex}:${row.dayIndex}`;

function flagChip(flag) {
  return h('span', { class: `zb-chip zb-flag zb-flag--${flagSeverity(flag)}`, title: flagMessage(flag) }, flagLabel(flag));
}

/** Punktlistan med underpunkter som egna listor. */
function notesList(items) {
  const root = h('ul');
  const stack = [root];
  for (const { level, text } of items) {
    while (stack.length > level + 1) stack.pop();
    while (stack.length < level + 1) {
      const parent = stack.at(-1).lastElementChild ?? stack.at(-1).appendChild(h('li'));
      stack.push(parent.appendChild(h('ul')));
    }
    stack.at(-1).append(h('li', {}, text));
  }
  return root;
}

/** "november 2026" för sektionens månad, annars var sektionen börjar i texten. */
function sectionMonth(sp) {
  if (sp.section.month === null) return `avsnittet på rad ${sp.section.lineNumber}`;
  return sp.year === null ? monthName(sp.section.month) : `${monthName(sp.section.month)} ${sp.year}`;
}

function sectionTitle(sp) {
  const name = sp.section.customerName?.trim();
  const parts = [name, sp.section.month !== null && sectionMonth(sp)].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Utan rubrik';
}

/** ctx = { api, google, setLeaveGuard, today, params } */
export async function render(el, { api, google, setLeaveGuard, today, params = {} }) {
  /**
   * Förhandsgranskningen, eller null.
   * { text, fromDrive, parsed, customers, projects, targets[s] = { name, canCreate, choice, projectId }, ticks, pinned, edited,
   *   result (validateImport), existing: Set('datum|projekt'), range: { from, to } | null, checked: Set(datum), stale }
   * fromDrive: dagarna hämtades från Dagbok i Drive; text är då DRIVE_SOURCE och jämförs inte med rutan.
   * stale: ett anrop till import_diary gick inte fram, så existing hämtas på nytt för alla datum innan nästa försök.
   * pinned: rader vars kryss satts av sidan när en ändring gav fel på en medtagen rad (se editDay).
   */
  let preview = null;
  let view = null; // DOM-delarna för förhandsgranskningen

  const textarea = h('textarea', { name: 'diary', rows: 14, spellcheck: 'false', value: draft.text,
    oninput: () => {
      draft.text = textarea.value;
      if (view) refresh();
    } });
  const previewButton = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Förhandsgranska');
  const pasteForm = h('form', { class: 'zb-form zb-card zb-import__paste', 'aria-label': 'Klistra in', onsubmit: onPreview },
    field('Klistra in dagboken', textarea),
    h('p', { class: 'zb-small zb-import__hint' }, SHEET_HINT),
    h('div', { class: 'zb-form__actions' }, previewButton));
  const fetchButton = h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: () => fetchDiary() }, 'Hämta från Dagbok');
  const driveSummary = h('p', { class: 'zb-import__summary', role: 'status' });
  const driveBody = h('div', { class: 'zb-import__drivebody' });
  const driveCard = h('section', { class: 'zb-card zb-import__drive', 'aria-label': 'Hämta från Dagbok' },
    h('h2', { class: 'zb-h3' }, 'Dagbok i Drive'),
    h('div', { class: 'zb-form__actions' }, fetchButton),
    driveSummary, driveBody);
  const done = h('p', { class: 'zb-import__done', role: 'status', hidden: true });
  const box = h('div', { class: 'zb-import__previewbox' });

  // ---- Hämta från Dagbok ----

  const differsTable = (differs) => h('div', { class: 'zb-import__tablewrap' },
    h('h3', { class: 'zb-h3' }, 'Skiljer sig från appen'),
    h('table', { class: 'zb-import__diff' },
      h('thead', {}, h('tr', {},
        ['Datum', 'Kund', 'I appen', 'I arket'].map((name, i) => h('th', { scope: 'col', class: i >= 2 ? 'zb-num' : null }, name)))),
      h('tbody', {}, differs.map((d) => h('tr', {},
        h('td', {}, d.date), h('td', {}, d.customerName),
        h('td', { class: 'zb-num' }, formatHours(d.appMinutes)),
        h('td', { class: 'zb-num' }, d.sheetMinutes === null ? 'ogiltiga timmar' : formatHours(d.sheetMinutes)))))));

  function summaryText({ newCount, existingCount }) {
    return `${newCount} ${plural(newCount, 'ny dag', 'nya dagar')} i dagboken · ${existingCount} finns redan i appen`;
  }

  /** Visar läget i kortet. summary är raden över rutan (tom när läget inte är ett lyckat svar). */
  function showState(result) {
    driveSummary.textContent = '';
    driveBody.replaceChildren(driveState(result, {
      google, reload: fetchDiary, connectText: 'Anslut Drive för att hämta dagboken.', tab: 'Dagbok', notConfiguredText: NOT_CONFIGURED,
    }));
  }

  function showResult(result, kept) {
    const empty = result.newCount === 0 && result.existingCount === 0;
    driveSummary.textContent = empty ? '' : summaryText(result);
    driveBody.replaceChildren(...[
      empty && h('p', { class: 'zb-body' }, EMPTY_TAB),
      !empty && result.newCount === 0 && h('p', { class: 'zb-body' }, NO_NEW_DAYS),
      kept && h('p', { class: 'zb-body' }, KEPT_PREVIEW),
      result.differs.length > 0 && differsTable(result.differs),
    ].filter(Boolean));
  }

  /**
   * Läser dagboken och visar läget i kortet. Nya dagar går till samma förhandsgranskning som inklistrad text.
   * Det senaste valet gäller: en lyckad hämtning ersätter en inklistrad förhandsgranskning (med frågan om den ändrats).
   * Ett misslyckat svar tar bara bort en förhandsgranskning som kom från Drive, så att den inte ser giltig ut.
   */
  async function fetchDiary() {
    if (fetchButton.disabled || fetchButton.hasAttribute('aria-busy')) return;
    let loaded;
    let next = null;
    done.hidden = true;
    setLocked(true);
    try {
      loaded = await busy(fetchButton, async () => {
        const result = await loadDiary(api, google);
        if (result.status === 'ok' && result.newCount > 0) next = await loadPreview(DRIVE_SOURCE, result.parsed, true);
        return result;
      }, 'Hämtar…');
    } catch (err) {
      if (!(err instanceof ApiError)) console.error('Dagboken gick inte att hämta', err);
      loaded = err instanceof ApiError
        ? { status: 'error', error: { message: err.message, code: 'api' } }
        : { status: 'failed' };
    } finally {
      setLocked(false);
    }

    const ok = loaded.status === 'ok';
    const replacing = preview !== null && (ok || preview.fromDrive);
    const kept = replacing && preview.edited && !(await confirmDialog(DISCARD_QUESTION, DISCARD_OPTIONS));
    if (ok) showResult(loaded, kept);
    else showState(loaded);
    if (kept) return;
    if (next) {
      preview = next;
      drawPreview();
    } else if (replacing) {
      preview = null;
      view = null;
      box.replaceChildren();
    }
  }

  // ---- Förhandsgranska ----

  async function onPreview(event) {
    event.preventDefault();
    if (previewButton.disabled || previewButton.hasAttribute('aria-busy')) return;
    clearError(pasteForm);
    const text = textarea.value;
    const parsed = parseInput(text);
    if (!parsed.sections.some((s) => s.days.length > 0)) return void showError(pasteForm, parsed.sheet ? NO_SHEET_ROWS : NO_DAYS);
    if (preview?.edited && !(await confirmDialog(DISCARD_QUESTION, DISCARD_OPTIONS))) return;
    let next;
    setLocked(true);
    try {
      next = await busy(previewButton, () => loadPreview(text, parsed, false), 'Läser in…');
    } catch (err) {
      return void showError(pasteForm, errorText(err));
    } finally {
      setLocked(false);
    }
    preview = next;
    done.hidden = true;
    drawPreview();
  }

  /** Hämtar kunder, projekt och befintlig tid för textens datum och bygger förhandsgranskningen. */
  async function loadPreview(text, parsed, fromDrive) {
    const dates = parsed.sections.flatMap((s) => s.days.map((d) => d.date)).filter(Boolean).sort();
    const range = dates.length > 0 ? { from: dates[0], to: dates.at(-1) } : null;
    const [customers, projects, existing] = await Promise.all([
      api.select('customers', 'select=id,name,is_active&order=name,id'),
      api.select('projects', 'select=id,customer_id,name,is_active&order=name,id'),
      range ? loadExisting(range.from, range.to) : new Set(),
    ]);
    const p = {
      text, fromDrive, parsed, customers, projects, ticks: new Map(), pinned: new Set(), edited: false, result: null,
      existing, range, checked: new Set(), stale: false,
    };
    p.targets = parsed.sections.map((section) => initialTarget(p, section));
    revalidate(p);
    return p;
  }

  const activeCustomers = (p) => p.customers.filter((c) => c.is_active);
  const activeProjects = (p, customerId) => p.projects.filter((x) => x.is_active && String(x.customer_id) === customerId);

  /** Förval: kunden som heter som rubriken, annars "Skapa kunden" om rubriken har ett namn som ingen kund har. */
  function initialTarget(p, section) {
    const name = section.customerName?.trim() ?? '';
    const matched = name === '' ? undefined : p.customers.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    const target = { name, canCreate: name !== '' && !matched, choice: CHOICE_NONE, projectId: null };
    if (matched?.is_active) chooseCustomer(p, target, String(matched.id));
    else if (target.canCreate) target.choice = CHOICE_NEW;
    return target;
  }

  function chooseCustomer(p, target, choice) {
    const known = activeCustomers(p).some((c) => String(c.id) === choice);
    target.choice = choice === CHOICE_NEW && target.canCreate ? CHOICE_NEW : known ? choice : CHOICE_NONE;
    target.projectId = known ? defaultProjectId(activeProjects(p, choice), DEFAULT_PROJECT) : null;
  }

  const projectFor = (p, s) => {
    const t = p.targets[s];
    return t.choice === CHOICE_NONE || t.choice === CHOICE_NEW ? null : t.projectId;
  };

  /**
   * Kalkylarket har inget projekt per rad, så en dag räknas som redan inläst när kundens tid finns på datumet i något
   * av kundens projekt (aktiva eller inte).
   */
  function customerProjectIds(p, projectId) {
    const own = p.projects.find((x) => x.id === projectId);
    return own ? p.projects.filter((x) => x.customer_id === own.customer_id).map((x) => x.id) : [projectId];
  }

  function revalidate(p) {
    p.result = validateImport(p.parsed, {
      today,
      projectForSection: (s) => projectFor(p, s),
      newCustomerForSection: (s) => (p.targets[s].choice === CHOICE_NEW && p.targets[s].canCreate ? p.targets[s].name : null),
      existsInDatabase: (date, projectId) => (p.parsed.sheet
        ? customerProjectIds(p, projectId).some((id) => p.existing.has(`${date}|${id}`))
        : p.existing.has(`${date}|${projectId}`)),
    });
  }

  const included = (p) => (row) => isIncluded(row, p.ticks.get(rowKey(row)));
  /**
   * Raden som ägaren vill ta med, även om den har fel: kryss, annars förvalet. En rad med fel och kryss tas inte
   * med men spärrar importen, så att den inte faller bort tyst.
   */
  const wanted = (p) => (row) => p.ticks.get(rowKey(row)) ?? row.includeByDefault;
  const sectionHasTarget = (p) => (s) => hasTarget(p.targets[s].choice, p.targets[s].canCreate, p.targets[s].projectId);

  // ---- Befintlig tid för datum som ändrats i tabellen ----

  const isChecked = (p, date) => (p.range !== null && date >= p.range.from && date <= p.range.to) || p.checked.has(date);

  /** Befintlig tid för alla datum mellan from och to, som 'datum|projekt'. */
  async function loadExisting(from, to) {
    const rows = await api.selectAll('time_entries', `select=date,project_id&date=gte.${from}&date=lte.${to}&order=date,id`);
    return new Set(rows.map((e) => `${e.date}|${e.project_id}`));
  }

  /** Hämtar befintlig tid för de datum som inte kontrollerats än. Svarar true om något hämtades. */
  async function checkDates(p, dates) {
    const missing = [...new Set(dates)].filter((d) => !isChecked(p, d)).sort();
    if (missing.length === 0) return false;
    const rows = await api.selectAll('time_entries', `select=date,project_id&date=in.(${missing.join(',')})&order=date,id`);
    for (const r of rows) p.existing.add(`${r.date}|${r.project_id}`);
    for (const d of missing) p.checked.add(d);
    return true;
  }

  /** Hämtar befintlig tid på nytt för alla datum och ersätter det som hämtats tidigare. */
  async function reloadDates(p, dates) {
    const sorted = [...dates].sort();
    const range = sorted.length > 0 ? { from: sorted[0], to: sorted.at(-1) } : null;
    p.existing = range ? await loadExisting(range.from, range.to) : new Set();
    Object.assign(p, { range, checked: new Set(), stale: false });
  }

  /** Efter ändrat datum. Går anropet inte fram kontrolleras datumet igen när ägaren importerar. */
  function checkEditedDate(p, date) {
    checkDates(p, [date]).then((loaded) => {
      if (loaded && preview === p) update();
    }, () => {});
  }

  // ---- Ritning ----

  /** Bygger sektionerna och sidfoten för förhandsgranskningen. Det som ändras sätts av refresh(). */
  function drawPreview() {
    const p = preview;
    const rows = new Map();
    const sections = p.result.sections.map((sp) => drawSection(p, sp, rows));
    const summary = h('p', { class: 'zb-import__summary' });
    const reason = h('p', { class: 'zb-small zb-import__reason' });
    const button = h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: onImport });
    const footer = h('section', { class: 'zb-card zb-import__footer', 'aria-label': 'Importera' },
      h('div', { class: 'zb-import__footline' }, summary, reason, button));
    const notice = p.parsed.missingStatus && h('p', { class: 'zb-import__notice', role: 'status' }, STATUS_MISSING);
    const fieldset = h('fieldset', { class: 'zb-import__preview' }, notice, sections, footer);
    view = { fieldset, rows, summary, reason, button, footer };
    box.replaceChildren(fieldset);
    refresh();
  }

  function drawSection(p, sp, rows) {
    const s = sp.sectionIndex;
    const target = p.targets[s];
    const customer = h('select', { name: 'customer' },
      h('option', { value: CHOICE_NONE }, 'Välj kund'),
      target.canCreate && h('option', { value: CHOICE_NEW }, `Skapa kunden "${target.name}"`),
      activeCustomers(p).map((c) => h('option', { value: String(c.id) }, c.name)));
    customer.value = target.choice;
    const project = h('select', { name: 'project' });
    const fillProjects = () => {
      if (target.choice === CHOICE_NEW) {
        project.replaceChildren(h('option', { value: '' }, `${DEFAULT_PROJECT} (ny)`));
      } else {
        const list = target.choice === CHOICE_NONE ? [] : activeProjects(p, target.choice);
        project.replaceChildren(
          target.projectId === null && h('option', { value: '' }, 'Välj projekt'),
          ...list.map((x) => h('option', { value: String(x.id) }, x.name)));
      }
      project.value = target.projectId === null ? '' : String(target.projectId);
      project.disabled = target.choice === CHOICE_NONE || target.choice === CHOICE_NEW;
    };
    fillProjects();
    customer.addEventListener('change', () => {
      chooseCustomer(p, target, customer.value);
      fillProjects();
      p.edited = true;
      update();
    });
    project.addEventListener('change', () => {
      target.projectId = project.value === '' ? null : Number(project.value);
      fillProjects();
      p.edited = true;
      update();
    });

    const headerFlags = sp.sectionFlags.filter((f) => f === FLAG.HEADER_SAYS_INVOICED);
    const issues = sp.section.lineIssues;
    const title = sectionTitle(sp);
    return h('section', { class: 'zb-card zb-import__section', 'aria-label': title },
      h('h2', { class: 'zb-h3' }, title),
      headerFlags.length > 0 && h('p', { class: 'zb-import__flags' }, headerFlags.map(flagChip)),
      issues.length > 0 && h('ul', { class: 'zb-import__issues', 'aria-label': 'Rader som inte kunde tolkas' },
        issues.map((i) => h('li', {}, flagChip(i.flag), ' ', h('span', {}, `rad ${i.lineNumber}: `), h('code', {}, i.text)))),
      h('div', { class: 'zb-import__target' }, field('Kund', customer), field('Projekt', project)),
      sp.rows.length === 0 ? h('p', { class: 'zb-small zb-import__empty' }, 'Inga dagar under den här rubriken.')
      : h('div', { class: 'zb-import__tablewrap' },
        h('table', { class: 'zb-import__table', role: 'table' },
          h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' },
            h('th', { scope: 'col', role: 'columnheader', class: 'zb-import__tickcol' }, 'Ta med'),
            h('th', { scope: 'col', role: 'columnheader', class: 'zb-import__datecol' }, 'Datum'),
            h('th', { scope: 'col', role: 'columnheader', class: 'zb-import__hourscol' }, 'Timmar'),
            h('th', { scope: 'col', role: 'columnheader' }, 'Anteckningar'),
            h('th', { scope: 'col', role: 'columnheader', class: 'zb-import__flagcol' }, 'Flaggor'))),
          h('tbody', { role: 'rowgroup' }, sp.rows.map((row) => drawRow(p, row, rows))))));
  }

  function drawRow(p, row, rows) {
    const { sectionIndex: s, dayIndex: d } = row;
    const check = h('input', { type: 'checkbox', onchange: () => {
      p.ticks.set(`${s}:${d}`, check.checked);
      p.pinned.delete(`${s}:${d}`);
      p.edited = true;
      refresh();
    } });
    const date = h('input', { type: 'text', class: 'zb-import__date', 'aria-label': 'Datum', value: row.day.dateText,
      inputmode: 'numeric', autocomplete: 'off', onchange: () => {
        editDay(s, d, (day) => withDateText(day, date.value));
        const edited = p.parsed.sections[s].days[d].date;
        if (edited) checkEditedDate(p, edited);
      } });
    const hours = h('input', { type: 'text', class: 'zb-import__hours', 'aria-label': 'Timmar', value: row.day.hoursText ?? '',
      inputmode: 'decimal', autocomplete: 'off', onchange: () => editDay(s, d, (day) => withHoursText(day, hours.value)) });
    const flags = h('td', { role: 'cell', class: 'zb-import__flags', 'data-label': 'Flaggor' });
    const tr = h('tr', { role: 'row' },
      h('td', { role: 'cell', class: 'zb-import__tickcol', 'data-label': 'Ta med' }, check),
      h('td', { role: 'cell', 'data-label': 'Datum' }, date),
      h('td', { role: 'cell', 'data-label': 'Timmar' }, hours),
      h('td', { role: 'cell', class: 'zb-import__notes', 'data-label': 'Anteckningar' }, notesList(row.day.notes)),
      flags);
    rows.set(`${s}:${d}`, { tr, check, flags });
    return tr;
  }

  /**
   * Ändrar en dag. Får en medtagen rad fel behåller den sitt kryss (och spärrar importen) i stället för att falla
   * bort. Ett sådant kryss släpps när felet är rättat, så att förvalet gäller igen.
   */
  function editDay(s, d, edit) {
    const p = preview;
    const key = `${s}:${d}`;
    const before = p.result.sections[s].rows[d];
    const wasIncluded = included(p)(before);
    const days = p.parsed.sections[s].days;
    days[d] = edit(days[d]);
    p.edited = true;
    revalidate(p);
    const row = p.result.sections[s].rows[d];
    if (hasError(row) && wasIncluded && !p.ticks.has(key)) {
      p.ticks.set(key, true);
      p.pinned.add(key);
    } else if (!hasError(row) && p.pinned.has(key)) {
      p.ticks.delete(key);
      p.pinned.delete(key);
    }
    refresh();
  }

  function update() {
    revalidate(preview);
    refresh();
  }

  /** Sätter kryss, flaggor, summa, knapp och orsak efter förhandsgranskningens läge. */
  function refresh() {
    const p = preview;
    const inc = included(p);
    const want = wanted(p);
    for (const sp of p.result.sections) {
      for (const row of sp.rows) {
        const ref = view.rows.get(rowKey(row));
        // En rad med fel och kryss går att kryssa ur; en rad med fel utan kryss går inte att kryssa.
        ref.check.checked = want(row);
        ref.check.disabled = hasError(row) && !want(row);
        ref.check.setAttribute('aria-label', `Ta med ${row.day.dateText}`);
        ref.tr.classList.toggle('zb-import__row--off', !inc(row));
        ref.flags.replaceChildren(...row.flags.map(flagChip));
      }
    }
    const totals = importTotals(p.result, inc);
    const reason = blockedReason(p, totals);
    view.summary.textContent = totals.footerText;
    view.reason.textContent = reason ?? '';
    view.reason.hidden = reason === null;
    if (!view.button.hasAttribute('aria-busy')) {
      view.button.textContent = totals.buttonText;
      view.button.disabled = reason !== null;
    }
  }

  /** Varför importen är spärrad, eller null. */
  function blockedReason(p, totals) {
    const want = wanted(p);
    const hasTargetFn = sectionHasTarget(p);
    if (!p.fromDrive && p.text !== textarea.value) return TEXT_CHANGED;
    if (isBlocked(p.result, want, hasTargetFn)) {
      if (p.result.sections.some((sp) => sp.rows.some((r) => want(r) && hasError(r)))) return FIX_ERRORS;
      const missing = p.result.sections.find((sp) => needsProject(sp, want, hasTargetFn(sp.sectionIndex)));
      return needsTarget(sectionMonth(missing));
    }
    return totals.included === 0 ? NOTHING_CHOSEN : null;
  }

  // ---- Importera ----

  /** Det som skickas: valda rader per sektion. Sektioner utan valda rader tas inte med. */
  function payloadSections(p) {
    const inc = included(p);
    return p.result.sections.flatMap((sp) => {
      const days = sp.rows.filter(inc)
        .map((r) => ({ date: r.day.date, minutes: r.day.minutes, notes: serializeNotes(r.day.notes) }));
      if (days.length === 0) return [];
      const t = p.targets[sp.sectionIndex];
      return [t.choice === CHOICE_NEW
        ? { project_id: null, new_customer_name: t.name, days }
        : { project_id: t.projectId, new_customer_name: null, days }];
    });
  }

  /** Flaggor och kryss för alla rader, för att se om en ny kontroll mot databasen ändrade något. */
  const selectionSignature = (p) => JSON.stringify(p.result.sections.map((sp) => sp.rows.map((r) => [included(p)(r), r.flags])));

  async function onImport() {
    const p = preview;
    const { button, footer } = view;
    if (button.disabled || blockedReason(p, importTotals(p.result, included(p))) !== null) return;
    clearError(footer);
    let outcome;
    setLocked(true);
    try {
      outcome = await busy(button, async () => {
        // Datum som ändrats i tabellen och inte kunnat kontrolleras mot databasen kontrolleras nu. Efter ett
        // anrop som inte gav svar hämtas allt på nytt (p.stale).
        const before = selectionSignature(p);
        const dates = p.result.sections.flatMap((sp) => sp.rows.map((r) => r.day.date)).filter(Boolean);
        const stale = p.stale;
        if (stale) await reloadDates(p, dates);
        if (stale || await checkDates(p, dates)) {
          revalidate(p);
          if (selectionSignature(p) !== before) return { changed: true };
        }
        const sections = payloadSections(p);
        const totals = importTotals(p.result, included(p));
        await api.rpc('import_diary', { p_source_text: p.text, p_sections: sections });
        return { totals, first: sections[0].days[0].date };
      }, 'Importerar…');
    } catch (err) {
      // Utan svar vet vi inte om importen hann sparas. Nästa försök hämtar då all befintlig tid på nytt, så att
      // dagar som redan sparats får "Finns redan" och inte skickas en gång till.
      if (!(err instanceof ApiError && err.code === 'ZB400')) p.stale = true;
      return void showError(footer, errorText(err));
    } finally {
      setLocked(false);
      if (preview === p) refresh();
    }
    if (outcome.changed) return void showError(footer, FOUND_EXISTING);
    imported(outcome, p.fromDrive);
  }

  /** Efter lyckad import: texten och förhandsgranskningen töms och resultatet visas med en länk till månaden. */
  function imported({ totals, first }, wasFromDrive) {
    preview = null;
    view = null;
    box.replaceChildren();
    driveSummary.textContent = '';
    driveBody.replaceChildren();
    if (!wasFromDrive) { // en hämtad förhandsgranskning rör inte det som ligger i textrutan
      draft.text = '';
      textarea.value = '';
    }
    const [year, month] = first.split('-');
    done.replaceChildren(totals.doneText, ' ',
      h('a', { href: `#/tid?m=${year}-${month}` }, `Visa ${monthName(Number(month))} ${year} i Tid`));
    done.hidden = false;
  }

  /** Spärrar texten, Förhandsgranska och tabellen medan något läses in eller importeras. */
  function setLocked(locked) {
    textarea.readOnly = locked;
    previewButton.disabled = locked;
    if (!fetchButton.hasAttribute('aria-busy')) fetchButton.disabled = locked;
    if (view) view.fieldset.disabled = locked;
  }

  setLeaveGuard(() => preview !== null || textarea.value.trim() !== '');
  el.replaceChildren(h('div', { class: 'zb-import' }, h('h1', { class: 'zb-h2' }, 'Importera dagbok'), driveCard, pasteForm, done, box));
  if (params.hamta === '1') fetchDiary();
}
