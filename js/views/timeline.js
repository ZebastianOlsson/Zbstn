// Tidslinje: det som ska göras i bolaget, när, och vad som är klart. Remsan överst visar ungefär ett år i tre spår, och
// listan under har samma saker i datumordning. Räknas i core/timeline.js. Egna uppgifter sparas i company_tasks.
import { h, busy, showError, clearError, errorText, confirmDialog } from '../ui.js';
import { monthName } from '../core/format.js';
import { daysBetween, daysText } from '../core/companyCalendar.js';
import { fiscalYearsUntil } from '../core/fiscalYear.js';
import { SOON_DAYS } from '../core/todo.js';
import {
  CATEGORIES, REPEAT_MONTHS, billingItems, calendarTasks, fiscalItems, isLate, ownTasks, readTask, repeatDates, sortItems,
  stripRange, taskItems,
} from '../core/timeline.js';
import { loadTimeline, addTasks, changeTask, removeTask } from '../taskData.js';
import { loadCalendar, CALENDAR_TAB } from '../companyData.js';
import { driveState } from './driveState.js';
import { problemList } from './problemList.js';

const NOT_INSTALLED = 'Kör supabase/07_tidslinje.sql i Supabase för att kunna lägga till och bocka av uppgifter.';
const GONE = 'Uppgiften finns inte längre.';
const MAX_WARNINGS = 5;
const LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));
let nextId = 0;

const monthLabel = (month) => `${monthName(Number(month.slice(5, 7)))} ${month.slice(0, 4)}`;

function field(label, input, check = false) {
  input.id = `tidslinje-${nextId++}`;
  const text = h('label', { for: input.id }, label);
  return h('div', { class: `zb-field${check ? ' zb-field--check' : ''}` }, check ? [input, text] : [text, input]);
}

/** ctx = { api, google, today, setLeaveGuard } */
export async function render(el, { api, google, today, setLeaveGuard }) {
  const root = h('div', { class: 'zb-tl', 'data-state': 'loading' },
    h('h1', { class: 'zb-h2' }, 'Tidslinje'), h('p', { class: 'zb-body', role: 'status' }, 'Hämtar tidslinjen…'));
  el.replaceChildren(root);
  const data = await loadTimeline(api);
  if (!root.isConnected) return;

  let { rows } = data.tasks;
  const { installed } = data.tasks;
  const billing = billingItems(data.entries, data.invoices, today);
  let category = 'all';
  let dirty = () => false; // osparat i det öppna formuläret
  setLeaveGuard(() => dirty());

  const problems = h('div', {});
  const warning = h('div', {});
  const strip = h('div', {});
  const list = h('div', { class: 'zb-tl__list' });
  const importBox = h('div', { class: 'zb-tl__import' });
  const importButton = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => busy(importButton, readCalendar, 'Läser…') },
    `Hämta från ${CALENDAR_TAB}`);
  const filters = [{ key: 'all', label: 'Alla' }, ...CATEGORIES].map(({ key, label }) => h('button', {
    type: 'button', class: 'zb-tl__filter', 'data-filter': key, 'aria-pressed': String(key === category), onclick: () => {
      category = key;
      for (const b of filters) b.setAttribute('aria-pressed', String(b.dataset.filter === key));
      drawList();
    },
  }, label));

  root.replaceChildren(
    h('div', { class: 'zb-tl__head' }, h('h1', { class: 'zb-h2' }, 'Tidslinje'),
      installed ? h('div', { class: 'zb-form__actions' }, importButton,
        h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: () => editTask(null) }, 'Ny uppgift')) : null),
    ...[installed ? null : h('p', { class: 'zb-card zb-body zb-tl__note' }, NOT_INSTALLED)].filter(Boolean),
    importBox, problems, warning, strip,
    h('div', { class: 'zb-tl__filters', role: 'group', 'aria-label': 'Visa' }, filters),
    list);
  draw();
  root.dataset.state = 'ready';

  function allItems() {
    return sortItems([...taskItems(rows), ...fiscalItems(data.fiscalSetting, rows, today), ...billing]);
  }

  function draw() {
    const items = allItems();
    drawWarning(items.filter((it) => isLate(it, today)));
    const scrolled = strip.querySelector('.zb-tl__scroll')?.scrollLeft ?? 0;
    strip.replaceChildren(stripCard(items, data.fiscalSetting, today, showItem));
    strip.querySelector('.zb-tl__scroll').scrollLeft = scrolled;
    drawList(items);
  }

  function drawWarning(late) {
    if (late.length === 0) return void warning.replaceChildren();
    const rest = late.length - MAX_WARNINGS;
    warning.replaceChildren(h('section', { class: 'zb-tl__warning', 'aria-label': 'Försenat' },
      h('p', { class: 'zb-tl__warningtitle' }, late.length === 1 ? '1 uppgift är försenad' : `${late.length} uppgifter är försenade`),
      h('ul', {}, late.slice(0, MAX_WARNINGS).map((it) => h('li', {},
        h('button', { type: 'button', class: 'zb-tl__jump', onclick: () => showItem(it.key) }, it.title), ` ${it.date}`)),
      rest > 0 ? h('li', {}, `… och ${rest} till.`) : null)));
  }

  function drawList(items = allItems()) {
    const shown = items.filter((it) => category === 'all' || it.category === category);
    const { from } = stripRange(today);
    const isOld = (it) => it.done && it.date !== null && it.date < from;
    const old = shown.filter(isOld);
    const current = shown.filter((it) => !isOld(it));
    const before = current.filter((it) => it.date !== null && it.date < today);
    const after = current.filter((it) => it.date !== null && it.date >= today);
    const undated = current.filter((it) => it.date === null);
    list.replaceChildren(...[
      old.length > 0 ? h('details', { class: 'zb-tl__old' }, h('summary', {}, `Äldre, klara (${old.length})`), months(old)) : null,
      ...months(before),
      h('p', { class: 'zb-tl__today' }, h('span', {}, `Idag ${today}`)),
      ...months(after),
      after.length === 0 ? h('p', { class: 'zb-body zb-tl__empty' }, 'Inget kommande.') : null,
      ...(undated.length > 0 ? group('Utan datum', undated) : []),
    ].filter(Boolean));
  }

  function months(items) {
    const byMonth = items.reduce((map, it) => {
      const month = it.date.slice(0, 7);
      return map.set(month, [...(map.get(month) ?? []), it]);
    }, new Map());
    return [...byMonth].flatMap(([month, own]) => group(monthLabel(month), own));
  }

  function group(title, items) {
    return [h('h2', { class: 'zb-label zb-tl__month' }, title), h('ul', { class: 'zb-tl__rows' }, items.map(row))];
  }

  function row(it) {
    const late = isLate(it, today);
    const manual = installed && !it.milestone && (it.taskId !== null || it.autoKey !== null);
    const state = it.done ? 'done' : late ? 'late' : 'open';
    const mark = manual
      ? h('button', { type: 'button', role: 'checkbox', class: 'zb-tl__mark', 'aria-checked': String(it.done), 'aria-label': `Klar: ${it.title}`,
        onclick: (event) => toggle(it, event.currentTarget) })
      : h('span', { class: `zb-tl__mark zb-tl__mark--auto${it.milestone ? ' zb-tl__mark--milestone' : ''}`, 'aria-hidden': 'true' });
    const days = it.date === null ? null : daysBetween(today, it.date);
    const soon = !it.done && !late && !it.milestone && days !== null && days <= SOON_DAYS;
    const status = it.milestone ? (days < 0 ? 'passerat' : daysText(days)) : it.done ? 'klart' : late ? `försenad, ${daysText(days)}` : days === null ? '' : daysText(days);
    return h('li', { class: `zb-tl__row zb-tl__row--${state}`, 'data-key': it.key, tabindex: '-1' }, mark,
      h('div', { class: 'zb-tl__what' },
        h('span', { class: 'zb-tl__title' }, it.href === null ? it.title : h('a', { href: it.href }, it.title)),
        h('span', { class: 'zb-small zb-tl__sub' }, [LABEL[it.category], it.note].filter(Boolean).join(' · ')),
        it.link === null && (it.taskId === null || it.autoKey !== null) ? null : h('span', { class: 'zb-small zb-tl__links' },
          it.link === null ? null : h('a', { href: it.link, target: '_blank', rel: 'noopener' }, 'Öppna länk'),
          it.taskId === null || it.autoKey !== null ? null : h('button', { type: 'button', class: 'zb-tl__edit', 'aria-label': `Ändra ${it.title}`,
            onclick: () => editTask(rows.find((r) => r.id === it.taskId)) }, 'Ändra'))),
      h('div', { class: 'zb-tl__when' },
        it.date === null ? null : h('span', {}, it.date),
        status === '' ? null : h('span', { class: `zb-small zb-tl__status${late ? ' zb-tl__status--late' : soon ? ' zb-tl__status--soon' : ''}` }, status)));
  }

  function rowOf(key) {
    return [...list.querySelectorAll('[data-key]')].find((li) => li.dataset.key === key);
  }

  /** Visar raden i listan, också när den är bortfiltrerad eller hopfälld. */
  function showItem(key) {
    if (!rowOf(key)) filters[0].click();
    const li = rowOf(key);
    li?.closest('details')?.setAttribute('open', '');
    li?.scrollIntoView({ block: 'center' });
    li?.focus({ preventScroll: true });
  }

  /** Bockar av eller ångrar. En framräknad uppgift är klar när dess rad finns, så där skapas eller tas raden bort. */
  async function toggle(it, button) {
    clearError(problems);
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (it.autoKey !== null) {
        if (it.done) {
          await removeTask(api, it.taskId);
          rows = rows.filter((r) => r.id !== it.taskId);
        } else {
          rows = [...rows, ...await addTasks(api, [{ auto_key: it.autoKey, title: it.title, due_date: it.date, category: it.category, done_on: today }])];
        }
      } else {
        const saved = await changeTask(api, it.taskId, { done_on: it.done ? null : today });
        rows = saved ? rows.map((r) => (r.id === saved.id ? saved : r)) : rows.filter((r) => r.id !== it.taskId);
        if (!saved) showError(problems, GONE);
      }
    } catch (err) {
      button.disabled = false;
      showError(problems, errorText(err));
      return;
    }
    if (!root.isConnected) return;
    const inOld = Boolean(button.closest('details')?.open);
    draw();
    if (inOld) list.querySelector('.zb-tl__old')?.setAttribute('open', '');
    rowOf(it.key)?.querySelector('.zb-tl__mark')?.focus({ preventScroll: true });
  }

  /** Rutan för en ny uppgift (task = null) eller en som ändras. */
  function editTask(task) {
    const title = h('input', { type: 'text', name: 'title', maxlength: 200, autocomplete: 'off', value: task?.title ?? '' });
    const date = h('input', { type: 'date', name: 'date', value: task?.due_date ?? '' });
    const select = h('select', { name: 'category' }, CATEGORIES.map((c) => h('option', { value: c.key }, c.label)));
    select.value = task?.category ?? (category === 'all' ? 'tax' : category);
    const note = h('textarea', { name: 'note', rows: 2, maxlength: 2000, value: task?.note ?? '' });
    const link = h('input', { type: 'url', name: 'link', autocomplete: 'off', placeholder: 'https://', value: task?.link ?? '' });
    const monthly = h('input', { type: 'checkbox', name: 'monthly' });
    const save = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara');
    const remove = task === null ? null : h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: async () => {
      if (!(await confirmDialog(`Ta bort "${task.title}"?`, { confirmText: 'Ta bort' }))) return;
      clearError(form);
      try {
        await busy(remove, () => removeTask(api, task.id), 'Tar bort…');
      } catch (err) {
        return void showError(form, errorText(err));
      }
      rows = rows.filter((r) => r.id !== task.id);
      finish();
    } }, 'Ta bort');
    const content = () => [title.value, date.value, select.value, note.value, link.value, monthly.checked].join('\n');

    const form = h('form', { class: 'zb-form', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      clearError(form);
      if (date.validity.badInput) return void showError(form, 'Datumet är inte färdigskrivet.');
      const read = readTask({ title: title.value, date: date.value, category: select.value, note: note.value, link: link.value, monthly: monthly.checked });
      if (read.error) return void showError(form, read.error);
      let saved;
      try {
        saved = await busy(save, async () => (task === null
          ? addTasks(api, repeatDates(read.task.due_date, monthly.checked).map((due) => ({ ...read.task, due_date: due })))
          : [await changeTask(api, task.id, read.task)].filter(Boolean)));
      } catch (err) {
        return void showError(form, errorText(err)); // texten ligger kvar
      }
      if (saved.length === 0) return void showError(form, GONE);
      const ids = new Set(saved.map((r) => r.id));
      rows = [...rows.filter((r) => !ids.has(r.id)), ...saved];
      finish(`task-${saved[0].id}`);
    } },
    h('h2', { class: 'zb-h3', id: 'tidslinje-ruta' }, task === null ? 'Ny uppgift' : 'Ändra uppgift'),
    field('Vad', title), field('Datum', date), field('Spår', select), field('Anteckning', note), field('Länk', link),
    task === null ? field(`Upprepa varje månad i ${REPEAT_MONTHS} månader`, monthly, true) : null,
    h('div', { class: 'zb-dialog__actions' }, remove,
      h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => dialog.close() }, 'Avbryt'), save));

    const dialog = h('dialog', { class: 'zb-dialog zb-tl__dialog', 'aria-labelledby': 'tidslinje-ruta' }, form);
    const untouched = content();
    dirty = () => dialog.isConnected && content() !== untouched;
    dialog.addEventListener('close', () => { dirty = () => false; dialog.remove(); });

    function finish(key = null) {
      dialog.close();
      if (!root.isConnected) return;
      draw();
      if (key !== null) showItem(key);
    }
    root.append(dialog); // försvinner med sidan
    dialog.showModal();
    title.focus();
  }

  /** Raderna i fliken Bolagskalender som tidslinjen saknar, att välja bland. Arket ändras inte. */
  async function readCalendar() {
    let result;
    try {
      result = await loadCalendar(api, google);
    } catch (err) {
      console.error('Bolagskalendern gick inte att läsa', err);
      result = { status: 'failed' };
    }
    if (!root.isConnected) return;
    const close = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost', onclick: () => importBox.replaceChildren() }, 'Stäng');
    const show = (...children) => importBox.replaceChildren(h('section', { class: 'zb-card zb-tl__importcard', 'aria-label': `Från ${CALENDAR_TAB}` },
      ...children.filter(Boolean)));
    if (result.status === 'missing_tab') return show(h('p', { class: 'zb-body' }, `Kalkylarket har ingen flik som heter ${CALENDAR_TAB}.`), close);
    if (result.status !== 'ok') {
      return show(driveState(result, { google, reload: readCalendar, connectText: `Anslut Drive för att läsa ${CALENDAR_TAB}.`, tab: CALENDAR_TAB }), close);
    }
    const unread = problemList(result.problems.map((p) => ({ tab: CALENDAR_TAB, ...p })));
    const found = calendarTasks(result.rows, ownTasks(rows));
    if (found.length === 0) return show(h('p', { class: 'zb-body', role: 'status' }, `Alla datum i ${CALENDAR_TAB} finns redan här.`), unread, close);
    const checks = found.map((task) => ({ task, input: h('input', { type: 'checkbox', checked: true }) }));
    const save = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Lägg till valda');
    const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
      event.preventDefault();
      clearError(form);
      const chosen = checks.filter((c) => c.input.checked).map((c) => c.task);
      if (chosen.length === 0) return void showError(form, 'Välj minst en rad.');
      try {
        rows = [...rows, ...await busy(save, () => addTasks(api, chosen))];
      } catch (err) {
        return void showError(form, errorText(err));
      }
      if (!root.isConnected) return;
      show(h('p', { class: 'zb-body', role: 'status' }, chosen.length === 1 ? '1 uppgift tillagd.' : `${chosen.length} uppgifter tillagda.`), close);
      draw();
    } },
    h('h2', { class: 'zb-h3' }, `Från ${CALENDAR_TAB}`),
    h('p', { class: 'zb-body' }, 'Välj vad som ska läggas till. Arket ändras inte.'),
    h('ul', { class: 'zb-tl__choices' }, checks.map(({ task, input }) => h('li', {}, h('label', {}, input,
      h('span', { class: 'zb-tl__choicedate' }, task.due_date), h('span', {}, task.title, ' ',
        h('span', { class: 'zb-small zb-tl__sub' }, `${LABEL[task.category]}${task.done_on === null ? '' : ', klar'}`)))))),
    h('div', { class: 'zb-form__actions' }, save, close));
    return show(form, unread);
  }
}

/** Remsan. Prickarna är genvägar för musen; skärmläsare och tangentbord har samma saker i listan. */
function stripCard(items, fiscalSetting, today, onPick) {
  const { from, to } = stripRange(today);
  const total = daysBetween(from, to) + 5; // lite luft, så att pricken på sista dagen syns hel
  const left = (date) => `${(daysBetween(from, date) / total) * 100}%`;
  const inside = (date) => date !== null && date >= from && date <= to;
  const months = [];
  for (let m = 0, year = Number(from.slice(0, 4)), month = Number(from.slice(5, 7)); m < 14; m += 1) {
    months.push({ date: `${year}-${String(month).padStart(2, '0')}-01`, month, year });
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  const dots = (key) => {
    const byDate = new Map();
    for (const it of items) if (it.category === key && inside(it.date)) byDate.set(it.date, [...(byDate.get(it.date) ?? []), it]);
    return [...byDate].map(([date, own]) => {
      const first = own.find((it) => isLate(it, today)) ?? own.find((it) => !it.done) ?? own[0];
      const state = isLate(first, today) ? 'late' : first.done ? 'done' : 'open';
      return h('span', { class: `zb-tl__dot zb-tl__dot--${state}`, style: `left:${left(date)}`, title: `${date} ${own.map((it) => it.title).join(', ')}`,
        onclick: () => onPick(first.key) });
    });
  };
  const years = fiscalSetting === null ? [] : fiscalYearsUntil(fiscalSetting, to).filter((y) => y.to >= from && y.start <= to);
  return h('div', { class: 'zb-card zb-tl__strip', 'aria-hidden': 'true' },
    h('div', { class: 'zb-tl__lanes' }, CATEGORIES.map((c) => h('span', {}, c.label))),
    h('div', { class: 'zb-tl__scroll', tabindex: '-1' }, h('div', { class: 'zb-tl__track' },
      months.map((m, i) => h('span', { class: 'zb-tl__tick', style: `left:${left(m.date)}` }, monthName(m.month).slice(0, 3),
        i === 0 || m.month === 1 ? h('b', {}, ` ${String(m.year).slice(2)}`) : null)),
      h('span', { class: 'zb-tl__now', style: `left:${left(today)}` }, h('span', {}, 'Idag')),
      CATEGORIES.map((c) => h('div', { class: 'zb-tl__lane', 'data-lane': c.key }, dots(c.key))),
      h('div', { class: 'zb-tl__years' }, years.map((y) => {
        const start = y.start < from ? from : y.start;
        const end = y.to > to ? to : y.to;
        return h('span', { style: `left:${left(start)};width:${((daysBetween(start, end) + 1) / total) * 100}%`, title: y.label }, 'Räkenskapsår');
      })))));
}
