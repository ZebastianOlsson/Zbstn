// En faktura: rader, summor och specifikation. Ett utkast kan ändras, förhandsgranskas, tas bort och utfärdas;
// en utfärdad faktura kan laddas ned, markeras betald och krediteras; en kreditfaktura kan markeras återbetald.
// Allt som visas kommer från databasen: summorna är de sparade på fakturan och en utfärdad faktura visas från
// sina frysta rader. Utkastets formulär byggs en gång och ligger kvar när sidan uppdateras, så att det ägaren
// skrivit inte försvinner.
import { h, busy, showError, clearError, errorText, confirmDialog } from '../ui.js';
import { ApiError, MESSAGES } from '../api.js';
import { formatHours, parseIsoDate } from '../core/format.js';
import { displayStatus, STATUS_LABEL, periodText, dueDate } from '../core/invoice.js';
import { buildInvoiceDocument } from '../core/invoiceDocument.js';
import { parseNotes, notesSummary } from '../core/notes.js';
import { renderInvoicePdf, FONT_FILES } from '../pdf/render.js';
import { documentInput, ensurePdf, unbilledEntries, readinessLinks, pdfFileName, PDF_BUCKET } from '../invoiceData.js';

const NOT_FOUND = 'Fakturan finns inte.';
const issueQuestion = (date, due) =>
  `Utfärda faktura med fakturadatum ${date} och förfallodatum ${due}? Numret sätts och fakturan kan inte ändras efteråt.`;
const ALREADY_ISSUED = 'Fakturan är redan utfärdad.';
const ALREADY_CREDITED = 'Fakturan är redan krediterad.';
// Samma mening som databasen (zb_check_invoice_date). Ett datum framåt i tiden skulle låsa nummerserien.
const FUTURE_DATE = 'Fakturadatumet kan inte vara senare än idag.';
const PDF_FAILED = 'Fakturan är utfärdad, men PDF:en kunde inte sparas.';
const SAVE_DRAFT_FIRST = 'Spara ändringarna i utkastet först.';
const DELETE_QUESTION = 'Ta bort utkastet? Tiden på det blir ofakturerad igen.';
const DATE_ERROR = 'Skriv datumen som ÅÅÅÅ-MM-DD.';
const PERIOD_ERROR = 'Perioden måste börja före den slutar.';
const NOTHING_TICKED = 'Kryssa i tiden som ska läggas till.';
const creditQuestion = (number, date) =>
  `Kreditera faktura ${number} med fakturadatum ${date}? En kreditfaktura på hela beloppet utfärdas och tiden blir ofakturerad igen.`;

/** Meddelandet som ska visas när nästa faktura ritas, t.ex. när en ny kreditfaktura öppnas: { id, text }. */
let pendingNotice = null;

// ---- PDF i webbläsaren ----

let fontsLoading = null;

/** Typsnitten hämtas en gång per sidvisning. Misslyckas hämtningen görs ett nytt försök nästa gång. */
function loadFonts() {
  fontsLoading ??= Promise.all(Object.entries(FONT_FILES).map(async ([key, path]) => {
    let response;
    try {
      response = await fetch(path);
    } catch {
      throw new ApiError(MESSAGES.network);
    }
    if (!response.ok) throw new Error(`Typsnittet ${path} kunde inte hämtas (${response.status}).`);
    return [key, new Uint8Array(await response.arrayBuffer())];
  })).then(Object.fromEntries, (err) => {
    fontsLoading = null;
    throw err;
  });
  return fontsLoading;
}

/** Fakturans PDF med pdf-lib och fontkit från vendor/ (index.html). */
async function renderPdf(doc) {
  const { PDFLib, fontkit } = window;
  if (!PDFLib || !fontkit) throw new Error('pdf-lib eller fontkit är inte laddat.');
  return renderInvoicePdf(doc, { PDFLib, fontkit, fonts: await loadFonts() });
}

/** Sparar en fil på ägarens dator. */
function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: fileName, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---- Små byggstenar ----

let nextId = 0;

function field(label, input, className = 'zb-field') {
  const id = `faktura-${nextId++}`;
  input.id = id;
  return h('div', { class: className }, h('label', { for: id }, label), input);
}

function checkField(label, input) {
  const id = `faktura-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field zb-field--check' }, input, h('label', { for: id }, label));
}

const dateInput = (name, value) => h('input', { type: 'text', name, value, inputmode: 'numeric', placeholder: 'ÅÅÅÅ-MM-DD', autocomplete: 'off' });

/** Ett kort med rubrik, som en region med rubrikens namn. */
function card(title, ...children) {
  const id = `faktura-${nextId++}`;
  return h('section', { class: 'zb-card zb-invoice__card', 'aria-labelledby': id },
    h('h2', { class: 'zb-h3', id }, title), ...children);
}

/** Punktlistan med underpunkter som egna listor. */
function notesList(items) {
  const root = h('ul', { class: 'zb-invoice__noteslist' });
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

const entryLabel = (verb, e) => `${verb} ${e.date}, ${e.projectName}, ${formatHours(e.minutes)}`;

// ---- Sidan ----

/** ctx = { api, navigate, setLeaveGuard, params: { id }, today } */
export async function render(el, { api, navigate, setLeaveGuard, params, today }) {
  if (!/^[0-9]+$/.test(params.id)) throw new ApiError(NOT_FOUND);
  const id = Number(params.id);
  const root = h('div', { class: 'zb-invoice', 'data-state': 'loading' });
  el.replaceChildren(root);

  /** Den ritade vyn: { status, dirty(), update(data) }. update finns bara för utkastet. */
  let view = null;
  let loadCount = 0;
  let notice = pendingNotice?.id === id ? pendingNotice.text : null;
  pendingNotice = null;

  setLeaveGuard(() => Boolean(view?.dirty()));

  async function load() {
    const input = await documentInput(api, id, today);
    if (input.invoice.status !== 'draft') return input;
    const { invoice, customer } = input;
    const [unbilled, missing] = await Promise.all([
      unbilledEntries(api, { id: invoice.customer_id, hourly_rate_ore: customer.hourly_rate_ore }, invoice.period_from, invoice.period_to),
      // Går listan inte att hämta visas den inte; databasen kontrollerar ändå när fakturan utfärdas.
      api.rpc('invoice_readiness', { p_invoice_id: invoice.id }).catch((err) => {
        console.error('Kunde inte hämta saknade uppgifter', err);
        return null;
      }),
    ]);
    return { ...input, unbilled, missing };
  }

  /** Hämtar fakturan på nytt och ritar den. Ett utkast som fortfarande är ett utkast uppdateras på plats. */
  async function refresh(nextNotice = null) {
    const current = ++loadCount;
    root.dataset.state = 'loading';
    let data;
    try {
      data = await load();
    } catch (err) {
      if (current !== loadCount) return;
      root.dataset.state = 'error';
      if (!view) throw err;
      // Sidan visar det som hämtades senast; felet står överst så att det syns.
      root.prepend(showError(root, errorText(err)));
      return;
    }
    if (current !== loadCount) return;
    notice = nextNotice;
    clearError(root);
    const status = data.invoice.status === 'draft' ? 'draft' : 'issued';
    if (view?.status === 'draft' && status === 'draft') view.update(data);
    else {
      view = status === 'draft' ? draftView(data) : issuedView(data);
      root.replaceChildren(view.el);
    }
    root.dataset.state = 'ready';
  }

  // ---- Gemensamt: rubrik, fakta, rader, summor och specifikation ----

  function header(data) {
    const inv = data.invoice;
    const shown = displayStatus(inv, today);
    const title = inv.status === 'draft' ? 'Utkast' : `${inv.is_credit_note ? 'Kreditfaktura' : 'Faktura'} ${inv.number}`;
    return h('div', { class: 'zb-invoice__head' },
      h('p', { class: 'zb-invoice__back' }, h('a', { href: '#/fakturor' }, '← Fakturor')),
      h('div', { class: 'zb-invoice__titlerow' },
        h('h1', { class: 'zb-h2' }, title),
        // Rubriken säger redan Utkast.
        inv.status !== 'draft' && h('span', { class: `zb-invoice__status zb-invoice__status--${shown}` }, STATUS_LABEL[shown])));
  }

  function facts(data) {
    const inv = data.invoice;
    const items = [
      ['Kund', inv.status === 'draft' ? inv.customer_name : inv.customer_snapshot?.name ?? inv.customer_name],
      ['Period', periodText(inv.period_from, inv.period_to)],
      inv.invoice_date && ['Fakturadatum', inv.invoice_date],
      inv.due_date && ['Förfallodatum', inv.due_date],
      inv.paid_date && ['Betald', inv.paid_date],
      inv.refunded_date && ['Återbetald', inv.refunded_date],
      inv.is_credit_note && ['Krediterar', h('a', { href: `#/fakturor/${inv.credits_invoice_id}` }, `faktura ${inv.credits_number}`)],
      inv.is_credited && ['Krediterad med', h('a', { href: `#/fakturor/${inv.credited_by_id}` }, `kreditfaktura ${inv.credited_by_number}`)],
    ].filter(Boolean);
    return h('dl', { class: 'zb-invoice__facts' },
      items.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))));
  }

  /** Raderna och summorna, med texterna från fakturans dokument (samma som i PDF:en). */
  function linesCard(doc) {
    return card('Rader',
      h('div', { class: 'zb-invoice__tablewrap' },
        h('table', { class: 'zb-invoice__table zb-invoice__lines' },
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col' }, 'Beskrivning'),
            h('th', { scope: 'col', class: 'zb-num' }, 'Antal'),
            h('th', { scope: 'col', class: 'zb-num' }, 'À-pris'),
            h('th', { scope: 'col', class: 'zb-num' }, 'Belopp'))),
          h('tbody', {}, doc.lines.length === 0
            ? h('tr', {}, h('td', { colspan: 4, class: 'zb-invoice__none' }, 'Ingen tid på utkastet än.'))
            : doc.lines.map((l) => h('tr', {},
              h('td', {}, l.description),
              h('td', { class: 'zb-num' }, l.quantity),
              h('td', { class: 'zb-num' }, l.unitPrice),
              h('td', { class: 'zb-num' }, l.amount)))))),
      h('table', { class: 'zb-invoice__totals' },
        h('tbody', {}, doc.totals.map(([label, amount]) => h('tr', {},
          h('th', { scope: 'row' }, label), h('td', { class: 'zb-num' }, amount))))),
      // Utkastets anteckning står i formuläret; en utfärdad fakturas visas här, som på PDF:en.
      !doc.isDraft && doc.note && h('div', { class: 'zb-invoice__savednote' },
        h('span', { class: 'zb-label' }, 'Anteckning'), h('p', { class: 'zb-body' }, doc.note)));
  }

  /** Specifikationen per dag. onRemove(entry, button) ger en Ta bort-knapp per rad (bara utkast). */
  function specCard(data, onRemove) {
    const inv = data.invoice;
    const rows = data.specification;
    const severalProjects = new Set(rows.map((r) => r.projectName)).size > 1;
    return card('Specifikation',
      !inv.include_specification && h('p', { class: 'zb-small zb-invoice__note' }, 'Specifikationen tas inte med i PDF:en.'),
      rows.length === 0 ? h('p', { class: 'zb-body zb-invoice__none' }, 'Ingen tid på utkastet än.')
        : h('div', { class: 'zb-invoice__tablewrap' },
          h('table', { class: 'zb-invoice__table zb-invoice__spec' },
            h('thead', {}, h('tr', {},
              h('th', { scope: 'col', class: 'zb-invoice__datecol' }, 'Datum'),
              severalProjects && h('th', { scope: 'col' }, 'Projekt'),
              h('th', { scope: 'col', class: 'zb-num zb-invoice__hourscol' }, 'Timmar'),
              h('th', { scope: 'col' }, 'Anteckningar'),
              onRemove && h('th', { scope: 'col', class: 'zb-invoice__actioncol' }, h('span', { class: 'zb-invoice__hidden' }, 'Ta bort')))),
            h('tbody', {}, rows.map((r) => {
              const remove = onRemove && h('button', { type: 'button', class: 'zb-btn zb-btn--ghost zb-invoice__small',
                'aria-label': entryLabel('Ta bort', r) }, 'Ta bort');
              remove?.addEventListener('click', () => onRemove(r, remove));
              return h('tr', {},
                h('td', { class: 'zb-invoice__datecol' }, r.date),
                severalProjects && h('td', {}, r.projectName),
                h('td', { class: 'zb-num' }, formatHours(r.minutes)),
                h('td', { class: 'zb-invoice__notes' }, notesList(parseNotes(r.notes))),
                remove && h('td', { class: 'zb-invoice__actioncol' }, remove));
            })))));
  }

  /** Raden med knappar överst och platsen för meddelandet om PDF:en. */
  function actionsBar(...buttons) {
    return h('div', { class: 'zb-invoice__actions' },
      notice && h('p', { class: 'zb-invoice__notice', role: 'status' }, notice),
      h('div', { class: 'zb-form__actions' }, buttons));
  }

  // ---- Utkastet ----

  function draftView(first) {
    const inv0 = first.invoice;
    const terms = first.customer.payment_terms_days ?? 0;
    const parts = {
      head: h('div'), lines: h('div'), spec: h('div'), add: h('div'),
    };

    // Utkastets formulär: period, anteckning och specifikation.
    const fields = {
      from: dateInput('from', inv0.period_from),
      to: dateInput('to', inv0.period_to),
      note: h('textarea', { name: 'note', rows: 3, value: inv0.note ?? '' }),
      spec: h('input', { type: 'checkbox', name: 'include_specification', checked: inv0.include_specification }),
    };
    const formValues = () => ({ from: fields.from.value, to: fields.to.value, note: fields.note.value, spec: fields.spec.checked });
    const rowValues = (inv) => ({ from: inv.period_from, to: inv.period_to, note: inv.note ?? '', spec: inv.include_specification });
    const same = (a, b) => a.from === b.from && a.to === b.to && a.note === b.note && a.spec === b.spec;
    let saved = rowValues(inv0);
    const formDirty = () => !same(formValues(), saved);

    const save = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara utkast');
    const formId = `faktura-${nextId++}`;
    const form = h('form', { class: 'zb-form zb-card zb-invoice__card', 'aria-labelledby': formId, onsubmit: async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      clearError(form);
      const from = parseIsoDate(fields.from.value);
      const to = parseIsoDate(fields.to.value);
      if (!from || !to) return void showError(form, DATE_ERROR);
      if (from > to) return void showError(form, PERIOD_ERROR);
      const sent = formValues();
      try {
        await busy(save, () => api.rpc('update_draft', {
          p_invoice_id: id, p_from: from, p_to: to, p_include_specification: fields.spec.checked, p_note: fields.note.value,
        }));
      } catch (err) {
        return void showError(form, errorText(err)); // texten ligger kvar
      }
      saved = sent;
      await refresh();
    } },
    h('h2', { class: 'zb-h3', id: formId }, 'Utkastet'),
    h('div', { class: 'zb-invoice__period' }, field('Från', fields.from), field('Till', fields.to)),
    field('Anteckning', fields.note),
    checkField('Ta med specifikation', fields.spec),
    h('div', { class: 'zb-form__actions' }, save));

    // Utfärda: datum, saknade uppgifter och knappen.
    const invoiceDate = dateInput('invoice_date', today);
    const due = dateInput('due_date', dueDate(today, terms));
    const defaults = { invoiceDate: invoiceDate.value, due: due.value };
    // Förfallodatumet följer fakturadatumet så länge det är det uträknade; ett handskrivet datum ligger kvar.
    let computedDue = due.value;
    invoiceDate.addEventListener('input', () => {
      const iso = parseIsoDate(invoiceDate.value);
      if (!iso || due.value !== computedDue) return;
      computedDue = dueDate(iso, terms);
      due.value = computedDue;
    });
    const missingBox = h('div', { class: 'zb-invoice__missingbox' });
    const issue = h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Utfärda faktura');
    const issueCard = card('Utfärda',
      h('div', { class: 'zb-invoice__period' }, field('Fakturadatum', invoiceDate), field('Förfallodatum', due)),
      missingBox,
      h('div', { class: 'zb-form__actions' }, issue));
    let issuing = false;
    issue.addEventListener('click', () => onIssue());

    async function onIssue() {
      if (issuing || issue.disabled) return;
      clearError(issueCard);
      if (formDirty()) return void showError(issueCard, SAVE_DRAFT_FIRST);
      const date = parseIsoDate(invoiceDate.value);
      const dueIso = parseIsoDate(due.value);
      if (!date || !dueIso) return void showError(issueCard, DATE_ERROR);
      if (date > today) return void showError(issueCard, FUTURE_DATE);
      issuing = true;
      try {
        if (!(await confirmDialog(issueQuestion(date, dueIso), { confirmText: 'Utfärda' }))) return;
        let pdfNotice;
        try {
          pdfNotice = await busy(issue, async () => {
            await api.rpc('issue_invoice', { p_invoice_id: id, p_invoice_date: date, p_due_date: dueIso });
            try {
              await ensurePdf(api, { id }, renderPdf);
              return null;
            } catch (err) {
              console.error('PDF:en kunde inte sparas', err);
              return PDF_FAILED;
            }
          }, 'Utfärdar…');
        } catch (err) {
          // En annan flik eller ett tidigare försök hann först: visa den utfärdade fakturan.
          if (err instanceof ApiError && err.message === ALREADY_ISSUED) return void (await refresh());
          return void showError(issueCard, errorText(err)); // datumen ligger kvar
        }
        await refresh(pdfNotice);
      } finally {
        issuing = false;
      }
    }

    // Lägg till tid: ofakturerad tid i utkastets period. Kryssen behålls när listan ritas om.
    const ticked = new Set();
    let unbilled = [];
    const addButton = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' }, 'Lägg till tid');
    const addList = h('div');
    const addCard = card('Lägg till tid', addList, h('div', { class: 'zb-form__actions' }, addButton));
    addButton.addEventListener('click', async () => {
      if (addButton.disabled) return;
      clearError(addCard);
      const ids = unbilled.filter((e) => ticked.has(e.id)).map((e) => e.id);
      if (ids.length === 0) return void showError(addCard, NOTHING_TICKED);
      try {
        await busy(addButton, () => api.rpc('set_draft_entries', { p_invoice_id: id, p_add: ids, p_remove: [] }), 'Lägger till…');
      } catch (err) {
        return void showError(addCard, errorText(err));
      }
      for (const entryId of ids) ticked.delete(entryId);
      await refresh();
    });

    function drawAdd(entries) {
      unbilled = entries;
      for (const entryId of [...ticked]) if (!entries.some((e) => e.id === entryId)) ticked.delete(entryId);
      addButton.hidden = entries.length === 0;
      if (entries.length === 0) {
        addList.replaceChildren(h('p', { class: 'zb-body zb-invoice__none' }, 'Ingen annan ofakturerad tid i perioden.'));
        return;
      }
      addList.replaceChildren(h('div', { class: 'zb-invoice__tablewrap' },
        h('table', { class: 'zb-invoice__table zb-invoice__add' },
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col', class: 'zb-invoice__tickcol' }, 'Med'),
            h('th', { scope: 'col', class: 'zb-invoice__datecol' }, 'Datum'),
            h('th', { scope: 'col' }, 'Projekt'),
            h('th', { scope: 'col', class: 'zb-num zb-invoice__hourscol' }, 'Timmar'),
            h('th', { scope: 'col' }, 'Anteckningar'))),
          h('tbody', {}, entries.map((e) => {
            const box = h('input', { type: 'checkbox', checked: ticked.has(e.id), 'aria-label': entryLabel('Ta med', e),
              onchange: () => (box.checked ? ticked.add(e.id) : ticked.delete(e.id)) });
            return h('tr', {},
              h('td', { class: 'zb-invoice__tickcol' }, box),
              h('td', { class: 'zb-invoice__datecol' }, e.date),
              h('td', {}, e.projectName),
              h('td', { class: 'zb-num' }, formatHours(e.minutes)),
              h('td', { class: 'zb-invoice__notes' }, notesSummary(e.notes, 80)));
          })))));
    }

    async function removeEntry(entry, button) {
      clearError(parts.spec);
      try {
        await busy(button, () => api.rpc('set_draft_entries', { p_invoice_id: id, p_add: [], p_remove: [entry.id] }), 'Tar bort…');
      } catch (err) {
        return void showError(parts.spec, errorText(err));
      }
      await refresh();
    }

    // Förhandsgranska och ta bort.
    const preview = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' }, 'Förhandsgranska PDF');
    const remove = h('button', { type: 'button', class: 'zb-btn zb-btn--ghost' }, 'Ta bort utkast');
    preview.addEventListener('click', () => {
      if (preview.disabled) return;
      clearError(parts.head);
      // Fliken öppnas direkt vid klicket, annars stoppar webbläsaren den.
      const tab = window.open('', '_blank');
      busy(preview, async () => {
        // Underlaget läses på nytt, så att förhandsgranskningen visar det som är sparat.
        const input = await documentInput(api, id, today);
        const bytes = await renderPdf(buildInvoiceDocument(input));
        return { blob: new Blob([bytes], { type: 'application/pdf' }), fileName: pdfFileName(input.invoice) };
      }, 'Skapar PDF…').then(({ blob, fileName }) => {
        if (!tab) return void download(blob, fileName);
        const url = URL.createObjectURL(blob);
        tab.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }, (err) => {
        tab?.close();
        showError(parts.head, errorText(err));
      });
    });
    remove.addEventListener('click', async () => {
      if (remove.disabled) return;
      clearError(parts.head);
      if (!(await confirmDialog(DELETE_QUESTION, { confirmText: 'Ta bort' }))) return;
      try {
        await busy(remove, () => api.rpc('delete_draft', { p_invoice_id: id }), 'Tar bort…');
      } catch (err) {
        return void showError(parts.head, errorText(err));
      }
      navigate('#/fakturor');
    });

    function update(data) {
      const inv = data.invoice;
      const doc = buildInvoiceDocument(data);
      parts.head.replaceChildren(header(data), facts(data), actionsBar(preview, remove));
      parts.lines.replaceChildren(linesCard(doc));
      parts.spec.replaceChildren(specCard(data, removeEntry));
      drawAdd(data.unbilled);
      // Formuläret följer det sparade, utom när ägaren har ändringar som inte är sparade.
      if (!formDirty()) {
        saved = rowValues(inv);
        fields.from.value = saved.from;
        fields.to.value = saved.to;
        fields.note.value = saved.note;
        fields.spec.checked = saved.spec;
      }
      const missing = data.missing ?? [];
      issue.disabled = missing.length > 0;
      missingBox.replaceChildren(...(missing.length === 0 ? [] : [
        h('p', { class: 'zb-small' }, 'Fyll i följande innan fakturan kan utfärdas:'),
        h('ul', { class: 'zb-invoice__missing' }, readinessLinks(missing).map((m) =>
          h('li', {}, `${m.text} (`, h('a', { href: m.href }, m.link), ')'))),
      ]));
    }

    const el = h('div', { class: 'zb-invoice__page' },
      parts.head,
      h('div', { class: 'zb-invoice__grid' }, form, issueCard),
      parts.lines,
      parts.spec,
      h('div', {}, addCard));
    update(first);
    return {
      status: 'draft',
      el,
      update,
      dirty: () => formDirty() || ticked.size > 0 || invoiceDate.value !== defaults.invoiceDate || due.value !== defaults.due,
    };
  }

  // ---- Utfärdad, betald eller kreditfaktura ----

  function issuedView(data) {
    const inv = data.invoice;
    const doc = buildInvoiceDocument(data);
    const head = h('div');
    const inputs = []; // datumfält: [input, förval]

    const pdfButton = inv.pdf_path
      ? h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Ladda ned PDF')
      : h('button', { type: 'button', class: 'zb-btn zb-btn--primary' }, 'Skapa PDF');
    pdfButton.addEventListener('click', async () => {
      if (pdfButton.disabled) return;
      clearError(head);
      if (inv.pdf_path) {
        try {
          await busy(pdfButton, async () => download(await fetchPdf(inv.pdf_path), pdfFileName(inv)), 'Hämtar…');
        } catch (err) {
          showError(head, errorText(err));
        }
        return;
      }
      try {
        await busy(pdfButton, () => ensurePdf(api, { id }, renderPdf), 'Skapar PDF…');
      } catch (err) {
        return void showError(head, errorText(err));
      }
      await refresh();
    });

    /**
     * Ett kort med text, ett datumfält (när label finns) och en knapp (när buttonText finns). Knappen frågar
     * (question(datum)) och kör sedan action(datum) med knappen spärrad. action svarar med det som ska göras
     * efteråt. Med notAfterToday vägras ett datum efter idag innan något frågas eller skickas.
     */
    function actionCard(title, { text, label, buttonText, busyText, action, question, notAfterToday = false, primary = true }) {
      const input = label ? dateInput('date', today) : null;
      if (input) inputs.push(input);
      const button = buttonText
        && h('button', { type: 'button', class: `zb-btn ${primary ? 'zb-btn--primary' : 'zb-btn--ghost'}` }, buttonText);
      const box = card(title,
        text && h('p', { class: 'zb-body' }, text),
        input && field(label, input),
        button && h('div', { class: 'zb-form__actions' }, button));
      if (!button) return box;
      let asking = false;
      button.addEventListener('click', async () => {
        if (asking || button.disabled) return;
        clearError(box);
        const date = input ? parseIsoDate(input.value) : null;
        if (input && !date) return void showError(box, 'Skriv datumet som ÅÅÅÅ-MM-DD.');
        if (notAfterToday && date > today) return void showError(box, FUTURE_DATE);
        asking = true;
        try {
          if (question && !(await confirmDialog(question(date), { confirmText: buttonText }))) return;
          let done;
          try {
            done = await busy(button, () => action(date), busyText);
          } catch (err) {
            return void showError(box, errorText(err)); // datumet ligger kvar
          }
          await done?.();
        } finally {
          asking = false;
        }
      });
      return box;
    }

    const cards = [];
    if (!inv.is_credit_note) {
      if (inv.status === 'paid') {
        cards.push(actionCard('Betalning', inv.is_credited ? { text: `Betald ${inv.paid_date}` } : {
          text: `Betald ${inv.paid_date}`, buttonText: 'Ångra betald', busyText: 'Sparar…', primary: false,
          action: async () => { await api.rpc('unmark_paid', { p_invoice_id: id }); return () => refresh(); },
        }));
      } else if (!inv.is_credited) {
        cards.push(actionCard('Betalning', {
          label: 'Betaldatum', buttonText: 'Markera betald', busyText: 'Sparar…',
          action: async (date) => { await api.rpc('mark_paid', { p_invoice_id: id, p_paid_date: date }); return () => refresh(); },
        }));
      }
      if (!inv.is_credited) {
        cards.push(actionCard('Kreditera', {
          text: 'En kreditfaktura på hela beloppet utfärdas och tiden blir ofakturerad igen.',
          label: 'Kreditfakturans datum', buttonText: 'Kreditera', busyText: 'Krediterar…', primary: false,
          question: (date) => creditQuestion(inv.number, date),
          notAfterToday: true,
          action: async (date) => {
            let creditId;
            try {
              creditId = await api.rpc('credit_invoice', { p_invoice_id: id, p_invoice_date: date });
            } catch (err) {
              // En annan flik eller ett tidigare försök hann först: visa fakturan som den är nu.
              if (err instanceof ApiError && err.message === ALREADY_CREDITED) return () => refresh();
              throw err;
            }
            try {
              await ensurePdf(api, { id: creditId }, renderPdf);
            } catch (err) {
              console.error('Kreditfakturans PDF kunde inte sparas', err);
              pendingNotice = { id: creditId, text: PDF_FAILED };
            }
            return () => navigate(`#/fakturor/${creditId}`);
          },
        }));
      }
    } else if (inv.original_paid) {
      cards.push(actionCard('Återbetalning', inv.refunded_date ? {
        text: `Återbetald ${inv.refunded_date}`, buttonText: 'Ångra återbetald', busyText: 'Sparar…', primary: false,
        action: async () => { await api.rpc('unmark_refunded', { p_credit_id: id }); return () => refresh(); },
      } : {
        text: 'Kunden har betalat originalet, så beloppet ska betalas tillbaka.',
        label: 'Återbetalningsdatum', buttonText: 'Markera återbetald', busyText: 'Sparar…',
        action: async (date) => { await api.rpc('mark_refunded', { p_credit_id: id, p_date: date }); return () => refresh(); },
      }));
    }

    head.append(header(data), facts(data), actionsBar(pdfButton));
    const el = h('div', { class: 'zb-invoice__page' },
      head,
      cards.length > 0 && h('div', { class: 'zb-invoice__grid' }, cards),
      linesCard(doc),
      !inv.is_credit_note && specCard(data, null));
    return { status: 'issued', el, dirty: () => inputs.some((input) => input.value !== today) };
  }

  /** Den sparade PDF:en via en signerad adress som gäller en minut. */
  async function fetchPdf(path) {
    const url = await api.signedUrl(PDF_BUCKET, path, 60);
    let response;
    try {
      response = await fetch(url);
    } catch {
      throw new ApiError(MESSAGES.network);
    }
    if (!response.ok) throw new ApiError(MESSAGES.generic, { status: response.status });
    return new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
  }

  await refresh(notice);
}
